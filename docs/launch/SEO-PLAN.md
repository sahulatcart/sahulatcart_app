# SEO plan — ranking for WhatsApp-selling searches

Written 2026-11-26 from live Google checks (Pakistan, signed out). Scope: the marketing site in `site/`.

## Where we are

- **Brand searches work.** `sahulat cart` → first. `sahulatcart` → Google rewrites it to "sahulat card"
  (the government health card); with the correction off we are first. Not a site fault; it fades as
  real people search the one-word name and other sites use it.
- **Product searches do not.** Not on page 1 for any of: `whatsapp automation pakistan`,
  `whatsapp sales bot pakistan`, `whatsapp chatbot roman urdu`, `whatsapp chatbot price in pakistan`,
  `whatsapp business api price in pakistan`, `whatsapp chatbot for ecommerce pakistan`,
  `whatsapp cod order confirmation`, `whatsapp par order kaise le`.
- **Why.** The site has 10 pages, five of them legal or support, and one page (`whatsapp-automation.html`,
  1,100 words) carries every product search. The sites on page 1 (thewhatbot.pk, ezitech.org,
  serveAI, GECA, Postabi, skillmentor.pk) have one page per phrase, a blog, and links from other sites.

## What we will not chase

`sehat card`, `sahulat bazaar`, `sahulat card`. Those searchers want a government service; official
sites will always be first, the visitors are not merchants, and adding the words risks a spam mark.

## Pages to build, in order

Phrases come from Google's own autocomplete for Pakistan, so each is something people type.

| # | Page (`site/…`) | Phrase it targets | Why this order |
|---|---|---|---|
| 1 | `roman-urdu-whatsapp-chatbot.html` | whatsapp chatbot roman urdu; urdu whatsapp chatbot | Our real difference (bargaining in Roman Urdu); page 1 is small agencies |
| 2 | `whatsapp-par-order-kaise-le.html` (written in Roman Urdu) | whatsapp par order kaise le / kaise kare | Weakest competition: YouTube videos and thin pages |
| 3 | `whatsapp-business-api-pricing-pakistan.html` | whatsapp business api price in pakistan; whatsapp chatbot price in pakistan | Highest demand (three autocomplete variants); buyers comparing cost |
| 4 | `whatsapp-cod-order-confirmation.html` | whatsapp cod order confirmation (+ message templates) | Nobody offers Roman Urdu templates; page 1 is Shopify apps |
| 5 | `whatsapp-chatbot-ecommerce-pakistan.html` | whatsapp chatbot for ecommerce / online stores pakistan | Crowded; needs pages 1–4 linking to it |
| 6 | `whatsapp-auto-reply-business.html` | whatsapp business auto reply kaise lagayen | How-to traffic; shows where the free app stops |
| 7 | Rewrite `whatsapp-automation.html` to ~2,000 words | whatsapp automation in pakistan; whatsapp chat automation in pakistan | The head term; hardest, so last |

Later, once these are indexed: one page per shop type (clothing, cosmetics, mobile accessories,
home food) and an honest comparison page ("WhatsApp API providers in Pakistan").

### Rules for every new page

- 900+ words that answer the phrase directly in the first paragraph; one `<h1>` containing the phrase.
- Facts only from the product as it is (see `docs/spec/`). No invented customer numbers or testimonials.
- Page 3's Meta message prices must be copied from Meta's current rate card on the day it is written.
- Canonical points at the `.html` URL; add the page to `site/sitemap.xml` by hand (it is not generated).
- Link each new page from the home page footer and from at least two other pages; link back to
  `pricing.html` and `demo.html`.
- Same footer as every page (legal name, address, phone, character for character).
- No new FAQPage markup: Google retired FAQ rich results in May 2026.
- After deploy: Search Console → URL Inspection → Request indexing.

## Links from other sites (owner)

Pages alone will not pass sites that have links. In rough order of value for effort:

1. Google Business Profile as "Sahulatcart" at the Lahore address, if customers can be served there.
2. Listings that use the one-word name and link to the site: Crunchbase, Product Hunt, G2 or Capterra,
   Pakistani startup and software directories.
3. One story pitched to a Pakistani tech outlet (TechJuice, ProPakistani, Startup Pakistan).
   "A bot that does bhao-taao in Roman Urdu" is a real hook.
4. Guest posts or founder posts on LinkedIn and Medium that link to pages 1–4, not only the home page.
5. Rename or close old "Sahulat Cart" Facebook pages we control, so one spelling is used everywhere.

## How we measure

Search Console → Performance → Queries, checked every two weeks:

- Impressions for `sahulatcart` (the autocorrect fading).
- Average position for each target phrase above. First goal: any position under 20.

Expected: pages 1, 2 and 4 on page 1–2 within 1–3 months of indexing; page 3 in 3–6 months;
`whatsapp automation` in 6–12 months. First place is never guaranteed.

Google Ads on the same phrases is the only way to appear at the top immediately; it is paid and optional.
