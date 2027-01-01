/**
 * Tile ids in a tile's docs page. A library's pages name the library's own
 * tiles by full tile id, under the coordinate the library is published as. The
 * tiles carry those ids only where the library is installed; while it is open
 * as the project they carry the project's own namespace.
 */

/** A line of markdown: the container markers and indentation before its content, and the content. */
interface DocsLine {
  prefix: string;
  text: string;
}

/** An open container block: a block quote, or a list item whose content is indented by a number of columns. */
type Container = "quote" | number;

interface OpenFence {
  /** The run of backticks or tildes that opened it. */
  marker: string;
  isBrain: boolean;
  /** How many containers the fence stands in. */
  depth: number;
}

const QUOTE_MARKER = /^ {0,3}> ?/;
const LIST_MARKER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?=\s|$)/;
const FENCE_OPENING = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})([\s\S]*))$/;
const HEADING = /^ {0,3}#{1,6}(?=\s|$)/;
/** A thematic break or the underline of a heading. */
const RULE_LINE = /^ {0,3}(?:=+|-+|([-*_])[ \t]*(?:\1[ \t]*){2,})\s*$/;
const TABLE_ROW = /^ {0,3}\|/;
/** An escaped character, a code span (its backticks and its content), or backticks that open none. */
const CODE_SPAN = /\\[\s\S]|(`+)(?!`)([\s\S]*?[^`])\1(?!`)|`+/g;
/** The start of a code span that is a tile reference. Markdown drops a blank at both ends of a span. */
const TILE_REFERENCE = /^tile:|^ tile:(?=[\s\S]* $)/;

/** A string of a JSON text, with the colon that makes it a key, or a bracket. */
const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g;
/** The keys of a `brain` fence that lead to its rules, its catalog entries and its lists of tiles. */
const FENCE_STRUCTURE_KEYS: ReadonlySet<string> = new Set(["ruleJsons", "children", "catalog", "when", "do", "tiles"]);
/** The keys of a `brain` fence whose strings are tile ids. */
const TILE_ID_KEYS: ReadonlySet<string> = new Set(["tile", "tileId", "when", "do", "tiles"]);
/** The keys of a catalog entry whose strings are type ids. */
const TYPE_ID_KEYS: ReadonlySet<string> = new Set(["varType", "valueType"]);

/**
 * `markdown` with each tile id under the namespace `from` put under the
 * namespace `to`: the ids of `` `tile:<tileId>` `` references, and the tile and
 * type ids of ```` ```brain ```` fences. All other text is returned as it is,
 * ids under other namespaces included.
 */
export function renamespaceDocsTileIds(markdown: string, from: string, to: string): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Where a namespace stands in an id: first, in an anonymous parameter's type
  // name, in a type id, and in an output's name, which follows a type id.
  const namespaces = new RegExp(`(^(?:anon\\.)?|<|>\\.)${escaped}(?=:)`, "g");
  const mapId = (id: string): string => id.replace(namespaces, (_match, before: string) => before + to);
  const mapTileId = (tileId: string): string => {
    // What follows a second arrow is a field name or a literal's label.
    const [area, id, ...rest] = tileId.split("->");
    return area.startsWith("tile.") && id !== undefined ? [area, mapId(id), ...rest].join("->") : tileId;
  };
  return mapDocsText(
    markdown,
    (text) => mapTileReferences(text, mapTileId),
    (body) => mapBrainFence(body, mapTileId, mapId)
  );
}

/** Map the tile id of each `tile:` code span of `text`, the inline content of one block. */
function mapTileReferences(text: string, mapTileId: (tileId: string) => string): string {
  return text.replace(CODE_SPAN, (span: string, ticks: string | undefined, content: string | undefined) => {
    const opening = content === undefined ? undefined : TILE_REFERENCE.exec(content)?.[0];
    if (ticks === undefined || content === undefined || opening === undefined) return span;
    return ticks + opening + mapTileId(content.slice(opening.length)) + ticks;
  });
}

/**
 * Map the tile ids and the type ids of a `brain` fence's body, keeping its
 * formatting. A body that is not JSON is returned as it is.
 */
function mapBrainFence(
  body: string,
  mapTileId: (tileId: string) => string,
  mapTypeId: (typeId: string) => string
): string {
  try {
    JSON.parse(body);
  } catch {
    return body;
  }
  /** The key each open object or array stands under, empty for one under none. */
  const path: string[] = [];
  let key = "";
  return body.replace(JSON_TOKEN, (token: string, text: string | undefined, colon: string | undefined) => {
    if (token === "{" || token === "[") {
      path.push(key);
    } else if (text === undefined) {
      key = path.pop() ?? "";
    } else if (colon !== undefined) {
      key = JSON.parse(text);
    } else if (path.every((under) => under === "" || FENCE_STRUCTURE_KEYS.has(under))) {
      const mapId = TILE_ID_KEYS.has(key) ? mapTileId : TYPE_ID_KEYS.has(key) ? mapTypeId : undefined;
      const value: string = JSON.parse(text);
      const mapped = mapId?.(value) ?? value;
      return mapped === value ? token : JSON.stringify(mapped);
    }
    return token;
  });
}

/**
 * Rewrite the two kinds of markdown text that hold tile ids: `mapInline` gets
 * the inline content of each paragraph, heading and table row, and
 * `mapBrainBody` the body of each `brain` fence, both without the markers of
 * the block quotes and lists around them. Other fences and indented code are
 * copied. Neither function may add or remove a line.
 */
function mapDocsText(
  markdown: string,
  mapInline: (text: string) => string,
  mapBrainBody: (text: string) => string
): string {
  const output: string[] = [];
  let containers: Container[] = [];
  let fence: OpenFence | undefined;
  /** The lines read of the open paragraph or of the open `brain` fence. */
  let open: DocsLine[] = [];

  const write = (lines: readonly DocsLine[], map: (text: string) => string): void => {
    const texts = map(lines.map((line) => line.text).join("\n")).split("\n");
    output.push(...lines.map((line, index) => line.prefix + texts[index]));
  };
  const closeBlock = (): void => {
    if (open.length > 0) write(open, fence ? mapBrainBody : mapInline);
    open = [];
    fence = undefined;
  };

  for (const source of markdown.split("\n")) {
    const { line, matched } = enterContainers(source, containers);

    if (fence && matched >= fence.depth) {
      if (isFenceClosing(line.text, fence.marker)) {
        closeBlock();
        output.push(source);
      } else if (fence.isBrain) {
        open.push(line);
      } else {
        output.push(source);
      }
      continue;
    }
    if (fence) closeBlock();

    // A line of plain text goes on with the open paragraph from outside its containers.
    const isContinuation = open.length > 0 && line.text.trim() !== "" && !startsBlock(line.text);
    if (matched < containers.length && !isContinuation) {
      closeBlock();
      containers = containers.slice(0, matched);
    }
    if (!isContinuation) {
      const opened = openContainers(line);
      if (opened.length > 0) closeBlock();
      containers.push(...opened);
    }

    const opening = FENCE_OPENING.exec(line.text);
    if (opening) {
      closeBlock();
      output.push(source);
      const language = (opening[2] ?? opening[4]).trim().split(/\s/)[0];
      fence = { marker: opening[1] ?? opening[3], isBrain: language === "brain", depth: containers.length };
    } else if (line.text.trim() === "" || RULE_LINE.test(line.text)) {
      closeBlock();
      output.push(source);
    } else if (HEADING.test(line.text) || TABLE_ROW.test(line.text)) {
      closeBlock();
      write([line], mapInline);
    } else if (open.length === 0 && indentColumns(line.text, 0) >= 4) {
      output.push(source);
    } else {
      open.push(line);
    }
  }
  closeBlock();
  return output.join("\n");
}

/** Strip from `source` the markers and indentation of the `containers` it goes on with, and count those. */
function enterContainers(source: string, containers: readonly Container[]): { line: DocsLine; matched: number } {
  const line: DocsLine = { prefix: "", text: source };
  let matched = 0;
  for (const container of containers) {
    if (container === "quote") {
      const marker = QUOTE_MARKER.exec(line.text)?.[0];
      if (marker === undefined) break;
      consume(line, marker.length);
    } else if (line.text.trim() !== "") {
      if (indentColumns(line.text, 0) < container) break;
      consume(line, indentLength(line.text, container));
    }
    matched++;
  }
  return { line, matched };
}

/** Strip from `line` the markers of the block quotes and list items that open on it, and return those. */
function openContainers(line: DocsLine): Container[] {
  const opened: Container[] = [];
  while (true) {
    const quote = QUOTE_MARKER.exec(line.text)?.[0];
    if (quote !== undefined) {
      consume(line, quote.length);
      opened.push("quote");
      continue;
    }
    const item = RULE_LINE.test(line.text) ? undefined : LIST_MARKER.exec(line.text)?.[0];
    if (item === undefined) return opened;
    consume(line, item.length);
    const padding = indentColumns(line.text, item.length);
    // Padding of five columns or more is one column, then indented code.
    const width = line.text.trim() === "" || padding > 4 ? 1 : padding;
    consume(line, indentLength(line.text, width));
    opened.push(item.length + width);
  }
}

function consume(line: DocsLine, length: number): void {
  line.prefix += line.text.slice(0, length);
  line.text = line.text.slice(length);
}

/** Columns of the leading blanks of `text`, which starts at column `start`. A tab reaches to the next multiple of four. */
function indentColumns(text: string, start: number): number {
  let column = start;
  for (const character of text) {
    if (character === "\t") column += 4 - (column % 4);
    else if (character === " ") column++;
    else break;
  }
  return column - start;
}

/** How many of the leading blanks of `text` make up `columns` columns. A tab of which only a part is needed is taken whole. */
function indentLength(text: string, columns: number): number {
  let length = 0;
  while (length < text.length && /[ \t]/.test(text[length]) && indentColumns(text.slice(0, length), 0) < columns) {
    length++;
  }
  return length;
}

/** Whether `text` closes the fence opened by `marker`: a run of the same character, at least as long. */
function isFenceClosing(text: string, marker: string): boolean {
  const run = /^ {0,3}(`+|~+)\s*$/.exec(text)?.[1];
  return run !== undefined && run[0] === marker[0] && run.length >= marker.length;
}

/** Whether `text` starts a block of its own rather than going on with the paragraph before it. */
function startsBlock(text: string): boolean {
  return [QUOTE_MARKER, LIST_MARKER, FENCE_OPENING, HEADING, RULE_LINE, TABLE_ROW].some((start) => start.test(text));
}
