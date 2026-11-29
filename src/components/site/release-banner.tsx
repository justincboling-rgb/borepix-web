import { BetaBanner } from "@/components/site/beta-banner";
import { commerceEnabled } from "@/lib/site";

/** The bar above the nav: the Alpha/Beta notice while the preview runs. Nothing renders once the store is live. */
export function ReleaseBanner() {
  return commerceEnabled ? null : <BetaBanner />;
}
