'use client';
import { useEffect } from 'react';
import AppShell, { type ShellVariant } from './AppShell';
import { waiting } from '../lib/connection';

/** The grey boxes of an order, a product or a shop: shown at the click (loading.tsx) and until its data is there. */
export default function PageLoading({ variant }: { variant?: ShellVariant }) {
  useEffect(() => waiting(), []);
  return (
    <AppShell variant={variant}>
      <div role="status" aria-label="Loading">
        <div className="skeleton" style={{ height: 40, width: 260, marginBottom: 20 }} />
        <div className="split"><div className="skeleton" style={{ height: 260 }} /><div className="skeleton" style={{ height: 200 }} /></div>
      </div>
    </AppShell>
  );
}
