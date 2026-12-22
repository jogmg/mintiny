'use client';

import { Toaster as SonnerToaster } from 'sonner';
import { LuCircleCheck, LuInfo, LuOctagonAlert, LuTriangleAlert } from 'react-icons/lu';

/**
 * App-wide toast host. Notifications appear at the bottom right and reuse the
 * shared border, shadow, and semantic colors so they match the notes UI.
 */
export function Toaster() {
  return (
    <SonnerToaster
      className="app-toaster"
      position="bottom-right"
      theme="light"
      offset={{ bottom: 20, right: 20 }}
      mobileOffset={{ bottom: 16, right: 16, left: 16 }}
      gap={10}
      icons={{
        success: <LuCircleCheck aria-hidden="true" />,
        info: <LuInfo aria-hidden="true" />,
        warning: <LuTriangleAlert aria-hidden="true" />,
        error: <LuOctagonAlert aria-hidden="true" />,
      }}
      toastOptions={{
        duration: 5000,
        classNames: {
          toast: 'app-toast',
          title: 'app-toast-title',
          description: 'app-toast-description',
          actionButton: 'app-toast-action',
        },
      }}
    />
  );
}
