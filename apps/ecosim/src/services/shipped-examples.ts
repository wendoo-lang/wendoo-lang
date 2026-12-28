import { readProjectDocument } from "@wendoo/app-host";
import type { ExampleCardItem } from "@wendoo/ui";
import { name as simName } from "../../package.json";
import fishSchoolPicture from "../../projects/fish-school.webp";
import fishSchoolDocument from "../../projects/fish-school.wendoo?raw";
import freezeTagPicture from "../../projects/freeze-tag.webp";
import freezeTagDocument from "../../projects/freeze-tag.wendoo?raw";
import meadowPicture from "../../projects/meadow.webp";
import meadowDocument from "../../projects/meadow.wendoo?raw";
import pinballPicture from "../../projects/pinball.webp";
import pinballDocument from "../../projects/pinball.wendoo?raw";

/** A project the app ships as an example. Its document holds its name and the description its card shows. */
export interface ShippedExample {
  /** Names the example in usage events. Never change it. */
  readonly id: string;
  /** Text of its `.wendoo` document. */
  readonly document: string;
  /** URL of the picture on its card, a shot of the running example. */
  readonly picture: string;
}

/** The examples the app ships, in the order the home screen shows them. */
export const shippedExamples: readonly ShippedExample[] = [
  { id: "meadow", document: meadowDocument, picture: meadowPicture },
  { id: "fish-school", document: fishSchoolDocument, picture: fishSchoolPicture },
  { id: "pinball", document: pinballDocument, picture: pinballPicture },
  { id: "freeze-tag", document: freezeTagDocument, picture: freezeTagPicture },
];

/** {@link shippedExamples} as their cards show them. */
export function exampleCardItems(): ExampleCardItem[] {
  return shippedExamples.map(({ id, document, picture }) => {
    const { content, diagnostics } = readProjectDocument(document, simName);
    if (!content) throw new Error(`the example ${id} is invalid: ${diagnostics[0]?.message}`);
    return { id, title: content.name, description: content.description, picture };
  });
}
