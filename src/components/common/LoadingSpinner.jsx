export function LoadingSpinner({ label = 'Loading...', fullScreen = false }) {
  const content = (
    <div className="flex flex-col items-center justify-center gap-3 py-10">
      <div className="h-9 w-9 rounded-full border-3 border-[#E6F3E6] border-t-[#1B5E20] animate-spin" />
      <p className="text-sm font-medium text-[#5A645A]">{label}</p>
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
    <div className="rounded-2xl border border-dashed border-[#1B5E20]/20 bg-[#FFFDF8] p-8 sm:p-10 text-center">
      {Icon && (
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E6F3E6] text-[#1B5E20]">
          <Icon className="h-6 w-6" />
        </div>
      )}
      <h3 className="font-display text-lg font-semibold text-[#143D18]">{title}</h3>
      {description && <p className="mt-1 text-sm text-[#5A645A] max-w-md mx-auto">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
