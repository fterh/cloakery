export const Glows = () => {
  return (
    <div
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      aria-hidden="true"
    >
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_45%_at_50%_-10%,rgba(24,24,27,0.06),transparent)] dark:bg-[radial-gradient(ellipse_80%_45%_at_50%_-10%,rgba(255,255,255,0.06),transparent)]" />
    </div>
  );
};
