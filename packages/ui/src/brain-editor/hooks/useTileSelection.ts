import { type IBrainTileDef, isVariableFactoryTileId, type LiteralDisplayFormat } from "@wendoo/core/brain";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import type { BrainTileFactoryDef } from "@wendoo/core/brain/tiles";
import { manufactureLiteralTile, manufactureVariableTile } from "@wendoo/core/brain/tiles";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LiteralCreationSeed } from "../ArmedTargetContext";
import { useBrainEditorConfig } from "../BrainEditorContext";
import { tileDefersToCreateDialog } from "../candidate-strip-model";
import { resolveTileVisual } from "../tile-visual-utils";
import { createdVariableNameClash } from "../variable-naming";

interface UseTileSelectionOptions {
  ruleDef: BrainRuleDef;
}

/**
 * Effects invoked when a picked factory tile defers completion to a
 * create-variable or create-literal dialog. Each receives the factory tile
 * and the pending `action` to run once the tile has been manufactured.
 */
export interface TileSelectionDeferralEffects {
  deferVariableCreation(factoryTileDef: BrainTileFactoryDef, action: (tileDef: IBrainTileDef) => void): void;
  deferLiteralCreation(
    factoryTileDef: BrainTileFactoryDef,
    action: (tileDef: IBrainTileDef) => void,
    seed: LiteralCreationSeed | undefined
  ): void;
}

/**
 * Route a picked tile to its selection action. Variable and literal factory
 * tiles defer: the matching effect receives the factory tile, the pending
 * action, and for a literal the `seed` its dialog opens on, and false is
 * returned. Nothing is placed and nothing is minted until that dialog is
 * submitted. Any other tile runs `action` immediately and returns true.
 */
export function routeTileSelection(
  tileDef: IBrainTileDef,
  action: (tileDef: IBrainTileDef) => void,
  effects: TileSelectionDeferralEffects,
  seed?: LiteralCreationSeed
): boolean {
  if (tileDefersToCreateDialog(tileDef)) {
    const factoryTileDef = tileDef as BrainTileFactoryDef;
    if (isVariableFactoryTileId(tileDef.tileId)) effects.deferVariableCreation(factoryTileDef, action);
    else effects.deferLiteralCreation(factoryTileDef, action, seed);
    return false;
  }
  action(tileDef);
  return true;
}

/**
 * Hook to handle tile selection flow, including variable creation for factory
 * tiles.
 *
 * A factory tile defers to a create dialog: submitting it runs the selection's
 * action with the tile the dialog names, and abandoning it runs nothing.
 */
export function useTileSelection({ ruleDef }: UseTileSelectionOptions) {
  const editorConfig = useBrainEditorConfig();

  const [showCreateVariableDialog, setShowCreateVariableDialog] = useState(false);
  const [showCreateLiteralDialog, setShowCreateLiteralDialog] = useState(false);
  const [pendingFactoryTile, setPendingFactoryTile] = useState<BrainTileFactoryDef | null>(null);
  const [pendingTileAction, setPendingTileAction] = useState<((tileDef: IBrainTileDef) => void) | null>(null);
  const [literalSeed, setLiteralSeed] = useState<LiteralCreationSeed | undefined>(undefined);

  // Store ruleDef in a ref so callbacks always access the latest value.
  // Without this, callbacks capture a stale closure over the initial ruleDef
  // and won't see subsequent prop updates.
  const ruleDefRef = useRef(ruleDef);
  useEffect(() => {
    ruleDefRef.current = ruleDef;
  }, [ruleDef]);

  const handleTileSelected = useCallback(
    (tileDef: IBrainTileDef, action: (tileDef: IBrainTileDef) => void, seed?: LiteralCreationSeed) => {
      routeTileSelection(
        tileDef,
        action,
        {
          deferVariableCreation: (factoryTileDef, pendingAction) => {
            setPendingFactoryTile(factoryTileDef);
            setPendingTileAction(() => pendingAction);
            setShowCreateVariableDialog(true);
          },
          deferLiteralCreation: (factoryTileDef, pendingAction, pendingSeed) => {
            setPendingFactoryTile(factoryTileDef);
            setPendingTileAction(() => pendingAction);
            setLiteralSeed(pendingSeed);
            setShowCreateLiteralDialog(true);
          },
        },
        seed
      );
    },
    []
  );

  const handleVariableNameSubmit = useCallback(
    (varName: string) => {
      if (!varName.trim() || !pendingFactoryTile || !pendingTileAction) return;

      const catalog = ruleDefRef.current.brain()?.catalog();

      const newTileDef = manufactureVariableTile(pendingFactoryTile, catalog, varName);
      if (newTileDef) {
        pendingTileAction(newTileDef);
      }

      setShowCreateVariableDialog(false);
      setPendingFactoryTile(null);
      setPendingTileAction(null);
    },
    [pendingFactoryTile, pendingTileAction]
  );

  /** The variable refusing `varName` for the variable being named, as the create dialog's `nameClash`. */
  const variableNameClash = useCallback(
    (varName: string) =>
      pendingFactoryTile
        ? createdVariableNameClash(ruleDefRef.current.brain()?.catalog(), varName, pendingFactoryTile.producedDataType)
        : undefined,
    [pendingFactoryTile]
  );

  /** Abandons the variable being named: nothing is placed. */
  const handleVariableDialogClose = useCallback(() => {
    setShowCreateVariableDialog(false);
    setPendingFactoryTile(null);
    setPendingTileAction(null);
  }, []);

  const handleLiteralValueSubmit = useCallback(
    (value: unknown, displayFormat?: LiteralDisplayFormat, displayName?: string) => {
      if (!pendingFactoryTile || !pendingTileAction) return;

      const catalog = ruleDefRef.current.brain()?.catalog();

      const newTileDef = manufactureLiteralTile(pendingFactoryTile, catalog, value, displayFormat, displayName);
      if (newTileDef) {
        pendingTileAction(newTileDef);
      }

      setShowCreateLiteralDialog(false);
      setPendingFactoryTile(null);
      setPendingTileAction(null);
      setLiteralSeed(undefined);
    },
    [pendingFactoryTile, pendingTileAction]
  );

  /** Abandons the literal being entered: nothing is placed. */
  const handleLiteralDialogClose = useCallback(() => {
    setShowCreateLiteralDialog(false);
    setPendingFactoryTile(null);
    setPendingTileAction(null);
    setLiteralSeed(undefined);
  }, []);

  const variableDialogTitle = pendingFactoryTile
    ? resolveTileVisual(editorConfig, pendingFactoryTile).label
    : "Create Variable";

  const literalDialogTitle = pendingFactoryTile
    ? resolveTileVisual(editorConfig, pendingFactoryTile).label
    : "Create Literal";

  const literalType = pendingFactoryTile?.producedDataType || "";

  return {
    showCreateVariableDialog,
    variableDialogTitle,
    showCreateLiteralDialog,
    literalDialogTitle,
    literalType,
    literalSeed,
    handleTileSelected,
    handleVariableNameSubmit,
    variableNameClash,
    handleVariableDialogClose,
    handleLiteralValueSubmit,
    handleLiteralDialogClose,
  };
}
