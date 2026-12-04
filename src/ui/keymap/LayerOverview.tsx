import {Pencil} from 'lucide-react';
import {useMemo} from 'react';
import {visibleKeys} from '@/definitions/geometry';
import {setLayer} from '@/state/actions';
import {useSelectedData} from '@/state/store';
import {Button, cx} from '@/ui/components/ui';
import {useLabelContext} from '@/ui/hooks';
import {KeyboardView} from '@/ui/keyboard/KeyboardView';
import {useLayerLabels} from '@/ui/keymap/useLayerLabels';

/** Every layer as a read-only card; also the printable sheet. */
export const LayerOverview = ({onEdit}: {onEdit: () => void}) => {
  const data = useSelectedData();
  const ctx = useLabelContext();
  const {labelFor, encoderLabelsFor} = useLayerLabels();
  const keys = useMemo(() => (data ? visibleKeys(data.definition, data.layoutOptions) : []), [data]);
  if (!data) return null;
  const trns = ctx.codec.value('KC_TRNS') ?? 1;
  const encodersMapped = data.encoderCount > 0;
  const emptyLayers = Array.from({length: data.layerCount}, (_, l) => l).filter((l) => data.keymap[l]?.every((code) => code === trns || code === 0) ?? true);
  const edit = (layer: number) => {
    setLayer(layer);
    onEdit();
  };

  return (
    <div id="layer-sheet" className="flex flex-col gap-4">
      <header className="hidden items-baseline justify-between border-b border-black pb-2 print:flex">
        <h1 className="text-lg font-bold">{data.name}</h1>
        <p className="text-[12px]">
          {emptyLayers.length > 0 && `Katman ${emptyLayers.join(', ')} boş (geçirgen) · `}
          {new Date().toLocaleDateString('tr-TR')} · Klavye Stüdyo
        </p>
      </header>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 print:block">
        {Array.from({length: data.layerCount}, (_, layer) => {
          const empty = emptyLayers.includes(layer);
          return (
            <article
              key={layer}
              data-testid="layer-card"
              data-layer={layer}
              onClick={() => edit(layer)}
              className={cx('layer-card cursor-pointer rounded-xl border border-border bg-surface p-3 transition-colors hover:border-border-strong print:mb-2 print:p-2', empty && 'opacity-60 print:hidden')}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Katman {layer}
                  {empty && <span className="ml-2 text-[12px] font-normal text-faint">boş/geçirgen</span>}
                </h2>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Pencil size={13} />}
                  className="print:hidden"
                  aria-label={`Katman ${layer} düzenle`}
                  onClick={(event) => {
                    event.stopPropagation();
                    edit(layer);
                  }}
                >
                  Düzenle
                </Button>
              </div>
              <KeyboardView
                keys={keys}
                labelFor={(key) => labelFor(layer, key)}
                encoderLabelsFor={encodersMapped ? (key) => encoderLabelsFor(layer, key) : undefined}
                className={cx('mx-auto w-full select-none', empty ? 'max-h-[16vh]' : 'max-h-[34vh]', 'print:max-h-[60mm]')}
                ariaLabel={`${data.name}, katman ${layer}`}
              />
            </article>
          );
        })}
      </div>
    </div>
  );
};
