import { GameObjects, type Scene } from "phaser";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import {
  BLOBS,
  blobShapesAt,
  COVERS,
  EDGE_PUSH,
  type GroundCover,
  groundSquaresIn,
  LIGHT_BLOB_COUNT,
  ROW_COUNT,
} from "./ground-field";

/** Seconds of the ground's time the squares of a row hold for once they are found. */
const SQUARES_HOLD = 0.5;
/** Age in seconds from which a row is found again, one row on a drawing, so that rows seldom run out together. */
const SQUARES_DUE = 0.42;
/** Canvas pixels an outline stays away from the squares it does not pass through. Its smooth edge takes half of one to either side. */
const OUTLINE_CLEARANCE = 1.5;

/** Passes on the place in the world, in widths of the world. */
const VERTEX_SOURCE = `
precision highp float;
uniform mat3 worldToClip;
attribute vec2 corner;
varying vec2 place;

void main() {
  gl_Position = vec4((worldToClip * vec3(corner, 1.0)).xy, 0.0, 1.0);
  place = corner / ${WORLD_WIDTH}.0;
}
`;

/** Both programs start with this. `paint` gives the color where each tint covers by so much. */
const PAINT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

vec4 paint(float light, float dark) {
  vec4 under = vec4(0.361, 0.424, 0.698, 1.0) * 0.13 * light;
  vec4 over = vec4(0.071, 0.090, 0.204, 1.0) * 0.15 * dark;
  return over + under * (1.0 - over.a);
}
`;

const FLAT_SOURCE = `${PAINT}
uniform vec2 covers;

void main() {
  gl_FragColor = paint(covers.x, covers.y);
}
`;

/**
 * Each blob is a field that is 1 on its outline and higher inside. The fields
 * of one tint add up, and the tint covers where the sum is over 1, so blobs
 * that come near flow into one. The edges of the world push the sum down, which
 * keeps every blob inside them. A field is a vec3: its value, then its slope,
 * which gives the distance to the outline for a smooth edge one pixel wide.
 * Lengths are in widths of the world.
 */
const EDGE_SOURCE = `${PAINT}
const vec2 WORLD = vec2(1.0, ${WORLD_HEIGHT / WORLD_WIDTH});
const float EDGE_PUSH = ${EDGE_PUSH.strength.toFixed(1)};
const float EDGE_REACH = ${EDGE_PUSH.reach / WORLD_WIDTH};
uniform vec2 centers[${BLOBS.length}];
uniform vec3 shapes[${BLOBS.length}];
uniform float pixel;
varying vec2 place;

float cover(vec3 field) {
  return clamp(0.5 + (field.x - 1.0) / (max(length(field.yz), 0.001) * pixel), 0.0, 1.0);
}

void main() {
  vec2 low = EDGE_PUSH * exp(-place / EDGE_REACH);
  vec2 high = EDGE_PUSH * exp((place - WORLD) / EDGE_REACH);
  vec3 light = -vec3(low.x + low.y + high.x + high.y, (high - low) / EDGE_REACH);
  vec3 dark = light;
  for (int i = 0; i < ${BLOBS.length}; i++) {
    vec2 away = place - centers[i];
    vec3 shape = shapes[i];
    vec2 scaled = vec2(dot(shape.xy, away), dot(shape.yz, away));
    float value = exp(1.0 - dot(away, scaled));
    vec3 field = vec3(value, -2.0 * value * scaled);
    if (i < ${LIGHT_BLOB_COUNT}) light += field; else dark += field;
  }
  gl_FragColor = paint(cover(light), cover(dark));
}
`;

/** Uniform `covers` of the squares that lie all in a tint. */
const FLAT_COVERS = { light: [1, 0], dark: [0, 1], both: [1, 1] } as const;

/** A row of the world: the corners of its squares, two triangles for each, and the time they were found for. */
interface Row {
  readonly corners: Readonly<Record<GroundCover, Float32Array>>;
  readonly seconds: number;
}

/**
 * The blobs of the ground, for a scene drawn with WebGL. The field that shapes
 * them is worked out only for the pixels of squares an outline may pass through;
 * a square all in a tint is filled with its color, and the rest is not drawn.
 * Which squares those are is found now and then for a short time ahead, a row
 * of the world at a time.
 */
export class GroundBlobs extends GameObjects.Extern {
  private readonly edgeProgram: Phaser.Renderer.WebGL.Wrappers.WebGLProgramWrapper;
  private readonly flatProgram: Phaser.Renderer.WebGL.Wrappers.WebGLProgramWrapper;
  private readonly corners: Phaser.Renderer.WebGL.Wrappers.WebGLBufferWrapper;
  private seconds = 0;
  private rows: Row[] = [];
  /** World pixels to a canvas pixel the rows were found for. */
  private pixelSize = 0;
  /** Where the corners of each kind of square lie in the buffer. */
  private readonly runs = new Map<GroundCover, { readonly first: number; readonly count: number }>();

  constructor(scene: Scene) {
    super(scene);
    const renderer = scene.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
    this.edgeProgram = renderer.createProgram(VERTEX_SOURCE, EDGE_SOURCE);
    this.flatProgram = renderer.createProgram(VERTEX_SOURCE, FLAT_SOURCE);
    this.corners = renderer.createVertexBuffer(new ArrayBuffer(0), renderer.gl.DYNAMIC_DRAW);
    // A context that comes back has the buffer empty.
    const forget = () => {
      this.rows = [];
    };
    renderer.on("restorewebgl", forget);
    this.once("destroy", () => {
      renderer.off("restorewebgl", forget);
      renderer.deleteProgram(this.edgeProgram);
      renderer.deleteProgram(this.flatProgram);
      renderer.deleteBuffer(this.corners);
    });
  }

  /** Have the blobs drawn as they are at a time. */
  moveTo(seconds: number): void {
    this.seconds = seconds;
  }

  /** Draw the blobs. Phaser calls this. */
  render(
    renderer: Phaser.Renderer.WebGL.WebGLRenderer,
    _camera: Phaser.Cameras.Scene2D.Camera,
    { a, b, c, d, e, f }: Phaser.GameObjects.Components.TransformMatrix
  ): void {
    const { gl, width, height } = renderer;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners.webGLBuffer);
    const pixelSize = 1 / Math.hypot(a, b);
    if (this.findSquares(pixelSize)) this.fillBuffer(gl);

    const [toRight, toTop] = [2 / width, -2 / height];
    // By columns.
    const worldToClip = [a * toRight, b * toTop, 0, c * toRight, d * toTop, 0, e * toRight - 1, f * toTop + 1, 1];

    const use = (program: Phaser.Renderer.WebGL.Wrappers.WebGLProgramWrapper) => {
      const webGLProgram = program.webGLProgram!;
      gl.useProgram(webGLProgram);
      const corner = gl.getAttribLocation(webGLProgram, "corner");
      gl.enableVertexAttribArray(corner);
      gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
      const uniform = (name: string) => gl.getUniformLocation(webGLProgram, name);
      gl.uniformMatrix3fv(uniform("worldToClip"), false, worldToClip);
      return uniform;
    };

    const edgeUniform = use(this.edgeProgram);
    const shapes = blobShapesAt(this.seconds);
    gl.uniform2fv(
      edgeUniform("centers"),
      shapes.flatMap(({ center }) => [center.x / WORLD_WIDTH, center.y / WORLD_WIDTH])
    );
    gl.uniform3fv(
      edgeUniform("shapes"),
      shapes.flatMap(({ matrix }) => matrix.map((part) => part * WORLD_WIDTH ** 2))
    );
    gl.uniform1f(edgeUniform("pixel"), pixelSize / WORLD_WIDTH);
    this.drawSquares(gl, "edge");

    const flatUniform = use(this.flatProgram);
    for (const cover of ["light", "dark", "both"] as const) {
      gl.uniform2fv(flatUniform("covers"), FLAT_COVERS[cover]);
      this.drawSquares(gl, cover);
    }
  }

  /** Find the squares of the rows that no longer hold, and of one that soon will not. Returns whether there were any. */
  private findSquares(pixelSize: number): boolean {
    if (pixelSize !== this.pixelSize) this.rows = [];
    this.pixelSize = pixelSize;
    let isOneFoundEarly = false;
    let isAnyFound = false;
    for (let i = 0; i < ROW_COUNT; i++) {
      const row = this.rows[i];
      const age = row ? Math.abs(this.seconds - row.seconds) : Number.POSITIVE_INFINITY;
      if (age < SQUARES_DUE || (age < SQUARES_HOLD && isOneFoundEarly)) continue;
      if (age < SQUARES_HOLD) isOneFoundEarly = true;
      isAnyFound = true;
      const { edge, light, dark, both } = groundSquaresIn(i, this.seconds, SQUARES_HOLD, OUTLINE_CLEARANCE * pixelSize);
      const corners = {
        edge: cornersOf(edge),
        light: cornersOf(light),
        dark: cornersOf(dark),
        both: cornersOf(both),
      };
      this.rows[i] = { corners, seconds: this.seconds };
    }
    return isAnyFound;
  }

  /** Fill the buffer bound with the corners of all squares. */
  private fillBuffer(gl: WebGLRenderingContext): void {
    const lengths = this.rows.flatMap(({ corners }) => COVERS.map((cover) => corners[cover].length));
    const all = new Float32Array(lengths.reduce((sum, each) => sum + each, 0));
    let length = 0;
    for (const cover of COVERS) {
      const first = length / 2;
      for (const { corners } of this.rows) {
        all.set(corners[cover], length);
        length += corners[cover].length;
      }
      this.runs.set(cover, { first, count: length / 2 - first });
    }
    gl.bufferData(gl.ARRAY_BUFFER, all, gl.DYNAMIC_DRAW);
  }

  private drawSquares(gl: WebGLRenderingContext, cover: GroundCover): void {
    const { first, count } = this.runs.get(cover)!;
    if (count > 0) gl.drawArrays(gl.TRIANGLES, first, count);
  }
}

/** The corners of squares listed as in {@link groundSquaresIn}, as two triangles for each. */
function cornersOf(squares: readonly number[]): Float32Array {
  const corners = new Float32Array(squares.length * 4);
  for (let i = 0; i < squares.length; i += 3) {
    const left = squares[i]!;
    const top = squares[i + 1]!;
    const right = left + squares[i + 2]!;
    const bottom = top + squares[i + 2]!;
    corners.set([left, top, left, bottom, right, bottom, left, top, right, bottom, right, top], i * 4);
  }
  return corners;
}
