import type { Assistant } from "@wendoo/assistant-panel";
import { AssistantSettings } from "@wendoo/assistant-panel";
import { DocMarkdown } from "@wendoo/docs";
import {
  Button,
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
  /** Take the keyboard as the dialog goes away. */
  onReturnKeyboard: () => void;
  /** The app's assistant, whose providers are managed from here. */
  assistant: Assistant;
}

/**
 * The app's settings. Save and Cancel govern the app's own; what is done in the
 * providers dialog, which the Assistant row opens over them, takes effect at once.
 */
export function SettingsDialog({ open, onOpenChange, onReturnKeyboard, assistant }: SettingsDialogProps) {
  const store = useEcosimEnvironment();
  const [draft, setDraft] = useState<AppSettings>(() => store.getAppSettings());

  useEffect(() => {
    if (open) setDraft(store.getAppSettings());
  }, [open, store]);

  const save = () => {
    const wasShowingBridge = store.getAppSettings().showBridgePanel;
    store.updateAppSettings(draft);
    if (wasShowingBridge && !draft.showBridgePanel && store.getUiPreferences().bridgeEnabled) {
      store.updateUiPreferences({ bridgeEnabled: false });
      store.track("vscode-bridge.disabled");
      store.endBridge();
      clearBindingToken();
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100dvh-var(--keyboard-inset,0px)-var(--viewport-pan,0px)-1rem)] flex-col sm:max-w-md rounded-2xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnKeyboard();
        }}
      >
        <DialogHeader className="shrink-0 border-b border-border pb-3">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Configure application settings</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto py-2">
          <AssistantSettings assistant={assistant} renderGuide={(markdown) => <DocMarkdown>{markdown}</DocMarkdown>} />
          <div className="space-y-4 border-t border-border pt-4">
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
        <DialogFooter className="shrink-0 border-t border-border pt-3">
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
