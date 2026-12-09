/**
 * Client-side GA4 & Consent Mode v2 helper.
 * Safely queues events into `window.dataLayer` (which GA4 honors only after
 * `consent` is granted by CookieBanner).
 */

export type AnalyticsEventName =
  | 'page_view'
  | 'whatsapp_click'
  | 'generate_lead'
  | 'review_badge_click'
  | 'cta_click';

export interface AnalyticsEventParams {
  [key: string]: string | number | boolean | undefined;
}

declare global {
  interface Window {
    dataLayer: unknown[];
    ga4Loaded?: boolean;
    __ebmInitialPageViewSent?: boolean;
    __ebmAnalyticsDelegated?: boolean;
  }
}

export function trackEvent(
  eventName: AnalyticsEventName | (string & {}),
  params: AnalyticsEventParams = {}
): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  const gtag = (...args: unknown[]) => {
    window.dataLayer.push(args);
  };
  gtag('event', eventName, {
    page_path: window.location.pathname,
    ...params,
  });
}

/**
 * Registers a single delegated click listener for `[data-track-event]` elements
 * so Astro View Transitions (`ClientRouter`) never stack duplicate listeners.
 */
export function initAnalyticsDelegation(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (window.__ebmAnalyticsDelegated) return;
  window.__ebmAnalyticsDelegated = true;

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const tracked = target?.closest<HTMLElement>('[data-track-event]');
    if (!tracked) return;

    const eventName = tracked.dataset.trackEvent;
    if (!eventName) return;

    trackEvent(eventName, {
      location: tracked.dataset.trackLocation || 'unknown',
      label: tracked.dataset.trackLabel || tracked.textContent?.trim().slice(0, 60) || '',
    });
  });
}
