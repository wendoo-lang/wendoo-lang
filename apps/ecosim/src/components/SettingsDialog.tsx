import type { Assistant } from "@wendoo/assistant-panel";
import { AssistantSettings } from "@wendoo/assistant-panel";
import { DocMarkdown } from "@wendoo/docs";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Switch,
} from "@wendoo/ui";
import { useEffect, useState } from "react";
import { useEcosimEnvironment } from "@/contexts/ecosim-environment";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@/services/app-settings";
import { clearBindingToken } from "@/services/binding-token-persistence";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The app's assistant, whose key is given and removed here. */
  assistant: Assistant;
  onBridgeDisabled?: () => void;
}

/**
 * The app's settings. Save and Cancel govern the app's own; what is done in the
 * Assistant section takes effect at once. The assistant's setup stands in place
 * of the rest while it is open, and changes not yet saved wait behind it.
 */
export function SettingsDialog({ open, onOpenChange, assistant, onBridgeDisabled }: SettingsDialogProps) {
  const store = useEcosimEnvironment();
  const [draft, setDraft] = useState<AppSettings>(() => store.getAppSettings());
  const [isSettingUpAssistant, setIsSettingUpAssistant] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(store.getAppSettings());
      setIsSettingUpAssistant(false);
    }
  }, [open, store]);

  const save = () => {
    const wasShowingBridge = store.getAppSettings().showBridgePanel;
    store.updateAppSettings(draft);
    if (wasShowingBridge && !draft.showBridgePanel && store.getUiPreferences().bridgeEnabled) {
      store.updateUiPreferences({ bridgeEnabled: false });
      store.track("vscode-bridge.disabled");
      store.endBridge();
      clearBindingToken();
      onBridgeDisabled?.();
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100dvh-var(--keyboard-inset,0px)-1rem)] flex-col sm:max-w-md rounded-2xl"
        onEscapeKeyDown={(event) => {
          if (!isSettingUpAssistant) return;
          event.preventDefault();
          setIsSettingUpAssistant(false);
        }}
      >
        <DialogHeader className="shrink-0 border-b border-border pb-3">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className={cn(isSettingUpAssistant && "sr-only")}>
            Configure application settings
          </DialogDescription>
        </DialogHeader>
        <div className={cn("flex min-h-0 flex-col gap-4", !isSettingUpAssistant && "overflow-y-auto py-2")}>
          <AssistantSettings
            assistant={assistant}
            renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>}
            isSettingUp={isSettingUpAssistant}
            onSettingUpChange={setIsSettingUpAssistant}
          />
          <div className={cn("space-y-4 border-t border-border pt-4", isSettingUpAssistant && "hidden")}>
            <div className="flex items-center justify-between">
              <label htmlFor="show-bridge-panel" className="text-sm font-medium">
                Show VS Code Bridge Panel
              </label>
              <Switch
                id="show-bridge-panel"
                checked={draft.showBridgePanel}
                onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, showBridgePanel: checked }))}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="vscode-bridge-url" className="text-sm font-medium">
                VS Code Bridge URL
              </label>
              <Input
                id="vscode-bridge-url"
                value={draft.vscodeBridgeUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, vscodeBridgeUrl: e.target.value }))}
                placeholder={DEFAULT_APP_SETTINGS.vscodeBridgeUrl}
              />
            </div>
          </div>
        </div>
        <DialogFooter className={cn("shrink-0 border-t border-border pt-3", isSettingUpAssistant && "hidden")}>
          <Button variant="cancel" className="rounded-lg" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="rounded-lg" onClick={save}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
