import {useCallback} from 'react';
import type {RenderKey} from '@/definitions/geometry';
import {keyLabel} from '@/keycodes/labels';
import {bindingKey} from '@/library/types';
import {useSelectedData} from '@/state/store';
import {actionKeyLabel, useBoundActions, useLabelContext} from '@/ui/hooks';

export type KeyPart = 'key' | 'ccw' | 'cw';

/** Label lookups for any layer, including library action labels. */
export const useLayerLabels = () => {
  const data = useSelectedData();
  const ctx = useLabelContext();
  const {vpid, bound} = useBoundActions();
  const cols = data?.matrix.cols ?? 1;

  const actionAt = useCallback(
    (layer: number, key: RenderKey, part: KeyPart) => {
      if (vpid === undefined) return undefined;
      const position =
        part === 'key'
          ? {vendorProductId: vpid, layer, row: key.row, col: key.col}
          : {
              vendorProductId: vpid,
              layer,
              row: -1,
              col: -1,
              encoder: {index: key.ei ?? 0, cw: part === 'cw'},
            };
      return bound.get(bindingKey(position));
    },
    [vpid, bound],
  );

  const labelFor = useCallback(
    (layer: number, key: RenderKey) => {
      const layerKeys = data?.keymap[layer];
      if (!key.hasMatrix || !layerKeys) return undefined;
      const label = keyLabel(layerKeys[key.row * cols + key.col] ?? 0, ctx);
      const action = actionAt(layer, key, 'key');
      return action ? actionKeyLabel(action, label) : label;
    },
    [data?.keymap, cols, ctx, actionAt],
  );

  const encoderLabelsFor = useCallback(
    (layer: number, key: RenderKey) => {
      const pair = key.ei !== undefined ? data?.encoders[layer]?.[key.ei] : undefined;
      if (!pair) return undefined;
      const side = (part: 'ccw' | 'cw', value: number) => {
        const label = keyLabel(value, ctx);
        const action = actionAt(layer, key, part);
        return action ? actionKeyLabel(action, label) : label;
      };
      return {ccw: side('ccw', pair[0]), cw: side('cw', pair[1])};
    },
    [data?.encoders, ctx, actionAt],
  );

  return {actionAt, labelFor, encoderLabelsFor};
};
