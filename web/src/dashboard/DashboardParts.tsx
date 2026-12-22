/** 看板操作共用的按钮高度和状态样式。 */
export const PRIMARY_LINK =
  "inline-flex min-h-[44px] items-center justify-center rounded-sm bg-accent px-3 text-sm font-medium text-white transition-opacity hover:opacity-90";
export const SECONDARY_LINK =
  "inline-flex min-h-[44px] items-center justify-center rounded-sm border border-line px-3 text-sm text-ink transition-colors hover:border-accent hover:text-accent";
export const SECONDARY_BUTTON =
  "min-h-[44px] rounded-sm border border-line px-3 text-sm text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-50";
export const DANGER_BUTTON =
  "min-h-[44px] rounded-sm border border-danger px-3 text-sm text-danger transition-colors hover:bg-danger hover:text-white disabled:opacity-50";

/** 小标题带一条底边：几张表连排时，边界靠线而不是靠间距猜。 */
export function SectionHeader({
  title,
  action,
}: {
  readonly title: string;
  readonly action?: JSX.Element;
}): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
      <h2 className="m-0 text-base font-semibold text-ink">{title}</h2>
      {action ?? null}
    </div>
  );
}
