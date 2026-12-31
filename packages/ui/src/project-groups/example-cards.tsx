import * as React from "react";

import { CardButton, CardFrame, CardGrid, CardPicture, CardText } from "./card-frame";

/** Summary of a project the app ships as an example. */
export interface ExampleCardItem {
  id: string;
  title: string;
  /** What the example shows, short enough for three lines of a card. */
  description: string;
  /** URL of a picture of it, 4 wide to 3 high. Give this or a `drawing`. */
  picture?: string;
  /** A drawing of it, in place of a picture. Fills a frame 4 wide to 3 high, and is decoration alone. */
  drawing?: React.ReactNode;
}

/** Props for {@link ExampleCards}. */
export interface ExampleCardsProps {
  examples: readonly ExampleCardItem[];
  /** The id of the element that names the list. */
  labelledBy: string;
  describedBy?: string;
  onSelect: (id: string) => void;
}

/** A grid of example cards in the order given. Choosing one opens a copy. */
export function ExampleCards({ examples, labelledBy, describedBy, onSelect }: ExampleCardsProps) {
  const id = React.useId();
  return (
    <CardGrid aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {examples.map((example) => (
        <CardFrame key={example.id} data-example={example.id}>
          <CardPicture src={example.picture} drawing={example.drawing} />
          <CardText title={example.title}>
            <span id={`${id}-${example.id}`}>{example.description}</span>
          </CardText>
          <CardButton
            aria-label={`Open a copy of ${example.title}`}
            aria-describedby={`${id}-${example.id}`}
            onClick={() => onSelect(example.id)}
          />
        </CardFrame>
      ))}
    </CardGrid>
  );
}
