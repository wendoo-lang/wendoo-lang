import type { Assistant } from "@wendoo/assistant-panel";
import { AssistantIntroduction } from "@wendoo/assistant-panel";
import { BrainCodeBlock, DocMarkdown, useDocsSidebar } from "@wendoo/docs";
import { Introduction } from "@wendoo/ui";
import { introductionRule } from "@/docs/introduction-rule";

const RULE_FENCE = JSON.stringify([introductionRule]);

/** {@link introductionRule} as a picture: it takes neither the pointer nor the keyboard. */
function RulePicture() {
  return (
    <div role="img" aria-label="A rule: when it sees a carnivore, it moves away from it.">
      <div inert className="-my-3">
        <BrainCodeBlock content={RULE_FENCE} meta="noframe" />
      </div>
    </div>
  );
}

/** What the home screen says of the app and of its assistant. */
export function HomeIntroduction({ assistant }: { assistant: Assistant }) {
  const { open: openDocs, navigateToEntry } = useDocsSidebar();
  return (
    <div className="space-y-5">
      <Introduction
        headline="Program the creatures of a small world"
        paragraphs={[
          "Carnivores, herbivores and plants share this world, and each kind follows a brain you can change.",
          "Brains are written in Wendoo, a language you build from tiles instead of typing. A rule says when something happens, and what to do.",
        ]}
        links={[
          {
            label: "How it works",
            onSelect: () => {
              openDocs();
              navigateToEntry("concepts", "about");
            },
          },
          { label: "Wendoo on a micro:bit", href: "https://microbit.playwendoo.com" },
        ]}
        picture={<RulePicture />}
      />
      <AssistantIntroduction
        assistant={assistant}
        exampleRequest="make it run from carnivores"
        renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
      />
    </div>
  );
}
