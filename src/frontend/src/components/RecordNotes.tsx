// Small form helpers shared by the project, attendance and settings cards.
import type { ReactNode } from "react";
import { toast } from "sonner";

export const run = async (job: () => Promise<unknown>, done?: string) => {
  try {
    await job();
    if (done) toast.success(done);
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "That did not work.");
    return false;
  }
};

/** A label wrapping its control component. */
export function Field({
  children,
  className,
}: { children: ReactNode; className?: string }) {
  // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as a child
  return <label className={className}>{children}</label>;
}
