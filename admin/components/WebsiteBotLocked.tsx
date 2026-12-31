'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, Info, Lock } from 'lucide-react';
import { apiJson } from '../lib/api';
import { useSiteUrl } from './AuthLayout';
import Dialog from './Dialog';

/**
 * What a shop without the website bot sees of it: the same places, blurred, with how to get it. The founders
 * decide who has it (`view` from GET /admin/website-bot): 'open' has everything, 'locked' sees this, and for
 * 'hidden' nothing of it is shown anywhere.
 */
export type WebsiteView = 'open' | 'locked' | 'hidden';
interface Offer { plan: string; asked: boolean; maxSites: number; messages: { limit: number } }

const PRODUCT_NAME = process.env.NEXT_PUBLIC_PRODUCT_NAME || 'Sahulatcart';

/** What it can do, in the merchant's words. Only what is built. */
const features = (o: Offer): string[] => [
  'Answers visitors on your own website, day and night, in Roman Urdu',
  'Tells prices and bargains, but never below your limits',
  'Takes orders: cash on delivery, or advance payment with a screenshot you verify',
  'Tells customers where their order is, also one they placed on WhatsApp',
  'Passes problems to you, and you answer from your inbox',
  `Works on up to ${o.maxSites} websites, each with its own name and products`,
  `${o.messages.limit.toLocaleString('en-PK')} messages a month, and you can buy more`,
  'Shows its chats, orders and sales on a page of its own',
];

function Features({ offer }: { offer: Offer }) {
  return <ul className="feature-list">{features(offer).map((f) => <li key={f}><Check size={16} aria-hidden /> <span>{f}</span></li>)}</ul>;
}

/** On Pro and not opened yet, buying is not what is missing. */
function HowToGet({ plan, asked, onGo }: { plan: string; asked: boolean; onGo?: () => void }) {
  const siteUrl = useSiteUrl();
  if (asked && plan !== 'pro') return <span className="strong">{ASKED}</span>;
  return plan === 'pro'
    ? <a className="btn" href={`${siteUrl}/support.html`} target="_blank" rel="noreferrer">Contact {PRODUCT_NAME}</a>
    : <Link className="btn" href="/billing?plan=pro" onClick={onGo}>Ask for Pro</Link>;
}
export const ASKED = 'You asked for Pro. We will tell you when it is ready.';
/** Pro is not sold yet, as on pricing.html. The day it is: "Buy Pro" here, in WebsiteBotRow, in Billing's hint and in routes/website-bot.ts. */
export const lockedTitle = (plan: string): string => (plan === 'pro' ? `You are on Pro. ${PRODUCT_NAME} turns the website bot on for you` : 'The website bot comes with Pro. Pro is coming soon');

/** The small "i" beside the locked button: what the website bot is and can do. */
export function WebsiteBotInfo({ offer }: { offer: Offer }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn subtle icon-btn sm" onClick={() => setOpen(true)} aria-label="What the website bot can do"><Info aria-hidden /></button>
      <Dialog open={open} onClose={() => setOpen(false)} title="What the website bot can do" actions={<HowToGet plan={offer.plan} asked={offer.asked} onGo={() => setOpen(false)} />}>
        <Features offer={offer} />
      </Dialog>
    </>
  );
}

/** A page of the website bot, as an example and blurred, with the offer on top. Nothing in the picture can be clicked or read out. */
export function WebsiteBotLocked({ children }: { children: ReactNode }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => { apiJson<Offer>('/api/v1/admin/website-bot').then(setOffer).catch(() => undefined); }, []);
  return (
    <div className="locked-page">
      <div className="blurred" aria-hidden ref={(el) => el?.setAttribute('inert', '')}>{children}</div>
      {offer && (
        <div className="card pad locked-card">
          <h2 className="m0"><Lock size={18} aria-hidden /> {lockedTitle(offer.plan)}</h2>
          <Features offer={offer} />
          <div className="row between"><HowToGet plan={offer.plan} asked={offer.asked} /><span className="hint">The page behind is an example.</span></div>
        </div>
      )}
    </div>
  );
}
