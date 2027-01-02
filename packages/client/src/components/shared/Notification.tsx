import { cn } from 'cn';
import { AlertCircle, AlertTriangle, CheckCircle, Info, X } from 'lucide-react';
import { useEffect } from 'react';

import { useStore, useStoreAction } from '@yuji/client/hooks/useStore';

import type { CSSProperties } from 'react';
import type { Notification as NotificationSchema } from '@yuji/client/app/Schema';

const TOAST_DURATION_MS = 5000;

const TOAST_VARIANT = {
  error: {
    icon: AlertCircle,
    variantClass: 'toast-variant-error',
  },
  warning: {
    icon: AlertTriangle,
    variantClass: 'toast-variant-warning',
  },
  info: {
    icon: Info,
    variantClass: 'toast-variant-info',
  },
  success: {
    icon: CheckCircle,
    variantClass: 'toast-variant-success',
  },
} as const;

const ToastItem = ({ notification, onDismiss }: { notification: NotificationSchema; onDismiss: (id: string) => void }) => {
  const { icon: IconComponent, variantClass } = TOAST_VARIANT[notification.type];

  useEffect(() => {
    const timer = setTimeout(() => onDismiss(notification.id), TOAST_DURATION_MS);
    return () => clearTimeout(timer);
  }, [notification.id, notification.timestamp, onDismiss]);

  return (
    <div className={cn('toast-container', variantClass)}>
      <div className="toast-icon-wrapper">
        <IconComponent size={18} />
      </div>

      <div className="toast-message">{notification.message}</div>

      <button onClick={() => onDismiss(notification.id)} className="toast-dismiss-btn">
        <X size={16} />
      </button>

      <div className="toast-progress-track">
        <div key={notification.timestamp} className="toast-progress-line" style={{ '--duration': `${TOAST_DURATION_MS}ms` } as CSSProperties} />
      </div>
    </div>
  );
};

export const Notification = () => {
  const notifications = useStore((s) => s.notifications);
  const clearNotification = useStoreAction((s, id: string) => s.clearNotification(id));

  return (
    <div className="fixed top-4 right-4 z-notification flex flex-col gap-2 pointer-events-none w-notification">
      {notifications.map((n) => (
        <ToastItem key={n.id} notification={n} onDismiss={clearNotification} />
      ))}
    </div>
  );
};
