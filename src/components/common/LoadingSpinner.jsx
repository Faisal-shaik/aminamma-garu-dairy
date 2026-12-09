export function LoadingSpinner({ label = 'Loading...', fullScreen = false }) {
  const content = (
    <div className="flex flex-col items-center justify-center gap-3 py-10">
      <div className="h-9 w-9 rounded-full border-3 border-[#DCE7D9] border-t-[#173D32] animate-spin" />
      <p className="text-sm font-medium text-[#4A554E]">{label}</p>
    </div>
  );

  if (fullScreen) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">{content}</div>
    );
  }
  return content;
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="rounded-3xl border border-dashed border-[#173D32]/20 bg-white p-5 sm:p-10 text-center shadow-xs">
      {Icon && (
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DCE7D9]/75 text-[#173D32]">
          <Icon className="h-6 w-6" />
        </div>
      )}
      <h3 className="font-display text-lg font-semibold text-[#102B24]">{title}</h3>
      {description && <p className="mt-1 text-sm text-[#4A554E] max-w-md mx-auto leading-relaxed">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
