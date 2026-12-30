# Athletic Lab Performance Testing Dashboard

Static dashboard for Athletic Lab scholastic sports performance testing data.
Designed for GitHub Pages deployment at **testing.athleticlab.com**.

## Features

- Live data from the ALTA testing feed (`https://trainwithalta.com/api/public/testing-dashboard`)
- Access-code login validated server-side by ALTA:
  - Athletes & parents use `firstname.lastname` (only athletes with results in the past 30 days are eligible)
  - Coaches & staff use an admin code — no code is stored in the page source
- 5 Chart.js charts with trendlines:
  - Jumping Power & Elasticity (RSI + Vertical Jump, dual-axis)
  - Upper Body Power & Endurance (Push Up, Pull-up)
  - Speed & Change of Direction (5-10-5 Right, 5-10-5 Left, 30m Sprint)
  - Nordic Curl Eccentric Duration
  - Max Strength (Back Squat, Bench Press, Power Clean, Front Squat, Push Press 1RMs)
- Age and age-group percentiles from ALTA shown in the table and chart tooltips
- Transposed data table: 12 most recent test weeks (Monday "week of" dates, M/D/YY)
- Weekly best aggregation (max for power metrics, min for time metrics)
- ≥2 SD outlier exclusion from athlete's own historical norm
- Test descriptions with link to Athletic Lab testing protocols page
- Dark/light mode toggle
- Landscape single-page print layout (Ctrl+P / Cmd+P)

## Deployment to GitHub Pages

1. Create a repository named `mikeyoungphd.github.io` (or any repo name)
2. Upload all files from this directory
3. Go to Settings → Pages → Source → Deploy from branch → `main` / `(root)`
4. The site will be available at `https://mikeyoungphd.github.io/`

### Custom Domain (testing.athleticlab.com)

1. The `CNAME` file in this repo is already set to `testing.athleticlab.com`
2. In GitHub repo Settings → Pages → Custom domain, enter `testing.athleticlab.com`
3. Configure DNS with your domain provider:
   - **A record**: `testing` → `185.199.108.153`
   - **A record**: `testing` → `185.199.109.153`
   - **A record**: `testing` → `185.199.110.153`
   - **A record**: `testing` → `185.199.111.153`
   - Or **CNAME**: `testing` → `mikeyoungphd.github.io`
4. Enable "Enforce HTTPS" in GitHub Pages settings

## Data Source

ALTA live testing feed: `POST https://trainwithalta.com/api/public/testing-dashboard`
with JSON body `{"code": "<access code>"}`. ALTA validates the code and returns
only that code's rows (one athlete, or every active Scholastic and Prep athlete
for a coach code). The endpoint only answers requests originating from
`testing.athleticlab.com`. Percentiles (`percentile`, `age_group_percentile`)
come from ALTA's youth standards and are displayed, never computed client-side.

Previously fed by a published Google Sheet; that connection was removed
(see `ALTA-DATA-FEED-HANDOFF.md` for the historical pipeline).

## Tech Stack

- Vanilla JS (no framework, no build step)
- Chart.js 4.4.3 (CDN)
- Google Fonts: Exo
- ALTA public testing API
