interface AlertBannerProps {
  kind: 'error' | 'success' | 'info';
  message: string;
  onDismiss?: () => void;
}

export function AlertBanner({ kind, message, onDismiss }: AlertBannerProps) {
  const role = kind === 'error' ? 'alert' : 'status';
  return (
    <div className={`alert alert-${kind}`} role={role} aria-live={kind === 'error' ? 'assertive' : 'polite'}>
      <span>{message}</span>
      {onDismiss && (
        <button type="button" className="alert-dismiss" onClick={onDismiss} aria-label="Dismiss notification">
          Close
        </button>
      )}
    </div>
  );
}
