import { Clapperboard } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A course's cover, or a quiet tint where there is none yet. Fills its box: the box gives the shape
 * (2.12:1 on a card), so a tall upload is cropped and never stretches the card.
 */
export function CoverArt({ url, className, alt = "" }: { url: string | null; className?: string; alt?: string }) {
  return url !== null ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={alt} loading="lazy" className={cn("absolute inset-0 size-full object-cover", className)} />
  ) : (
    <span
      aria-hidden
      data-testid="no-cover"
      className={cn("bg-studio-tint text-studio-blue-ink absolute inset-0 flex size-full items-center justify-center", className)}
    >
      <Clapperboard className="size-9" strokeWidth={1.4} />
    </span>
  );
}
