import { useDocsSidebar } from "@wendoo/docs";
import { Button, type ProfileChipProps } from "@wendoo/ui";
import { BookOpen, Info, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { ProfileMenu } from "@/components/ProfileMenu";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import { pageIdentity } from "@/services/page-identity";

/** An icon button of the app's toolbar. */
export function ToolbarButton({ icon: Icon, ...props }: { icon: LucideIcon } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="sm" className="h-7 w-7 p-0" {...props}>
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}

interface AppControlsProps {
  /** Whether nobody can sign in or out from here now. */
  isProfileDisabled?: boolean;
  /** The end of the width left to it that the profile stands at. */
  profileAlign?: ProfileChipProps["align"];
}

/** What the home screen and the dashboard both offer: the profile, about and documentation. */
export function AppControls({ isProfileDisabled = false, profileAlign }: AppControlsProps) {
  const { chrome } = useEcosimEnvironment();
  const { toggle: toggleDocs, isOpen: isDocsOpen, open: openDocs, navigateToEntry } = useDocsSidebar();
  return (
    <>
      {chrome.showProfile && pageIdentity && (
        <ProfileMenu identity={pageIdentity} disabled={isProfileDisabled} align={profileAlign} />
      )}
      <ToolbarButton
        icon={Info}
        title="About"
        aria-label="About this app"
        onClick={() => {
          openDocs();
          navigateToEntry("concepts", "about");
        }}
      />
      <ToolbarButton
        icon={BookOpen}
        title="Documentation"
        aria-label="Toggle documentation panel"
        aria-expanded={isDocsOpen}
        aria-controls="docs-sidebar"
        onClick={toggleDocs}
      />
    </>
  );
}
