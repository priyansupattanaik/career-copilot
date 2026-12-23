import { CrossfadeLabel } from "@/components/ui/motion-system";

interface StateLabelCrossfadeProps<T extends string> {
  value: T;
  options: readonly T[];
  className?: string;
}

/**
 * Layered opacity crossfade for stateful button/status labels.
 * Stacks every label option in the same grid cell so width never jumps
 * and text never snaps mid-transition.
 */
export function StateLabelCrossfade<T extends string>({
  value,
  options,
  className,
}: StateLabelCrossfadeProps<T>) {
  return <CrossfadeLabel value={value} labels={options} className={className} />;
}
