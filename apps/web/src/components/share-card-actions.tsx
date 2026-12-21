'use client';

import { toBlob } from 'html-to-image';
import { useState, type ReactNode } from 'react';
import { LuDownload } from 'react-icons/lu';
import { Loader } from './ui';

interface ShareCardActionsProps {
  cardId: string;
  fileName: string;
  children?: ReactNode;
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export function ShareCardActions({ cardId, fileName, children }: ShareCardActionsProps) {
  const [saving, setSaving] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveCard() {
    const card = document.getElementById(cardId);
    if (!card) {
      setError('Could not find the card to save.');
      return;
    }

    setSaving(true);
    setError(null);
    setHidden(true);

    try {
      // Let the action buttons disappear before the card is captured.
      await nextPaint();
      const blob = await toBlob(card, { cacheBust: true, pixelRatio: 2 });
      if (!blob) throw new Error('The card image was empty.');

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      setError('Could not save the card. Please try again.');
    } finally {
      setHidden(false);
      setSaving(false);
    }
  }

  return (
    <div
      className="flex flex-wrap items-center justify-end gap-2"
      style={hidden ? { display: 'none' } : undefined}
    >
      {error ? (
        <span role="alert" className="text-xs font-semibold text-[var(--danger)]">
          {error}
        </span>
      ) : null}
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={saveCard}
        disabled={saving}
        title="Save this card as an image"
        aria-label="Save this card as an image"
      >
        {saving ? <Loader /> : <LuDownload className="inline-icon" aria-hidden="true" />}
        {saving ? 'Saving…' : 'Save card'}
      </button>
      {children}
    </div>
  );
}
