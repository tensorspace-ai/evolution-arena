import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const promoDirectory = path.dirname(fileURLToPath(import.meta.url));
const workDirectory = path.join(promoDirectory, '.work');
const sourceVideo = path.join(workDirectory, 'evolution-arena-source.webm');
const baseUrl = process.env.EVOLUTION_ARENA_URL || 'http://127.0.0.1:4178';
const headless = process.env.PLAYWRIGHT_HEADLESS === '1';

await mkdir(workDirectory, { recursive: true });

async function launchBrowser() {
  const launchOptions = {
    headless,
    args: ['--autoplay-policy=no-user-gesture-required'],
  };

  try {
    return await chromium.launch({ ...launchOptions, channel: 'chrome' });
  } catch (error) {
    console.warn(`Chrome was unavailable (${error.message.split('\n')[0]}), using Playwright Chromium.`);
    return chromium.launch(launchOptions);
  }
}

const browser = await launchBrowser();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1,
  recordVideo: {
    dir: workDirectory,
    size: { width: 1280, height: 720 },
  },
});
const page = await context.newPage();
const video = page.video();
const pageErrors = [];

page.on('pageerror', (error) => pageErrors.push(error.message));
page.setDefaultTimeout(15_000);
await page.bringToFront();
await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__EVOLUTION_ARENA__));

await page.addStyleTag({
  content: `
    html, body, canvas { cursor: none !important; }
    .toast-stack { display: none !important; }

    #promo-copy {
      position: fixed;
      z-index: 90;
      left: 50%;
      top: 102px;
      width: max-content;
      max-width: 760px;
      min-width: 510px;
      padding: 12px 24px 14px;
      border: 1px solid rgba(217, 255, 143, 0.2);
      border-radius: 18px;
      color: #f2f8ed;
      text-align: center;
      background: linear-gradient(145deg, rgba(9, 25, 19, 0.92), rgba(5, 15, 12, 0.84));
      box-shadow: 0 18px 60px rgba(0, 0, 0, 0.3), inset 0 1px rgba(255, 255, 255, 0.06);
      backdrop-filter: blur(18px) saturate(1.2);
      opacity: 0;
      transform: translate(-50%, -9px) scale(0.985);
      transition: opacity 420ms ease, transform 420ms ease;
      pointer-events: none;
    }

    #promo-copy.is-bottom {
      top: auto;
      bottom: 24px;
      min-width: 450px;
      padding-block: 10px 12px;
      transform: translate(-50%, 9px) scale(0.985);
    }

    #promo-copy.is-visible {
      opacity: 1;
      transform: translate(-50%, 0) scale(1);
    }

    #promo-copy .promo-kicker {
      display: block;
      margin-bottom: 4px;
      color: #b9f36a;
      font: 800 9px/1.2 Manrope, system-ui, sans-serif;
      letter-spacing: 0.22em;
      text-transform: uppercase;
    }

    #promo-copy .promo-title {
      display: block;
      font: 700 28px/1.08 Manrope, system-ui, sans-serif;
      letter-spacing: -0.035em;
    }

    #promo-copy .promo-detail {
      display: block;
      margin-top: 5px;
      color: #a9b9aa;
      font: 500 11px/1.4 'DM Sans', system-ui, sans-serif;
    }

    #promo-copy.is-bottom .promo-title { font-size: 22px; }

    #promo-end {
      position: fixed;
      z-index: 110;
      inset: 0;
      display: grid;
      place-items: center;
      color: #f2f8ed;
      text-align: center;
      background:
        radial-gradient(circle at 50% 43%, rgba(185, 243, 106, 0.15), transparent 30%),
        rgba(3, 12, 9, 0.84);
      backdrop-filter: blur(14px) saturate(0.9);
      opacity: 0;
      transition: opacity 650ms ease;
      pointer-events: none;
    }

    #promo-end.is-visible { opacity: 1; }
    #promo-end .promo-end-content { transform: translateY(-3px); }
    #promo-end .promo-emblem {
      display: grid;
      place-items: center;
      width: 72px;
      height: 72px;
      margin: 0 auto 22px;
      border: 1px solid rgba(185, 243, 106, 0.28);
      border-radius: 50%;
      color: #b9f36a;
      font: 500 31px/1 Manrope, sans-serif;
      background: rgba(185, 243, 106, 0.08);
      box-shadow: 0 0 55px rgba(185, 243, 106, 0.12);
    }

    #promo-end .promo-brand {
      color: #b9f36a;
      font: 800 10px/1 Manrope, sans-serif;
      letter-spacing: 0.3em;
      text-transform: uppercase;
    }

    #promo-end h2 {
      margin: 13px 0 12px;
      font: 800 58px/0.98 Manrope, sans-serif;
      letter-spacing: -0.06em;
    }

    #promo-end p {
      margin: 0;
      color: #a9b9aa;
      font: 500 15px/1.5 'DM Sans', sans-serif;
    }
  `,
});

await page.evaluate(() => {
  const copy = document.createElement('div');
  copy.id = 'promo-copy';
  copy.innerHTML = '<span class="promo-kicker"></span><span class="promo-title"></span><span class="promo-detail"></span>';
  document.body.appendChild(copy);

  const end = document.createElement('div');
  end.id = 'promo-end';
  end.innerHTML = `
    <div class="promo-end-content">
      <div class="promo-emblem">⌬</div>
      <span class="promo-brand">Evolution Arena</span>
      <h2>How will you evolve?</h2>
      <p>Survive the world. Shape the species.</p>
    </div>
  `;
  document.body.appendChild(end);
});

const wait = (milliseconds) => page.waitForTimeout(milliseconds);

async function showCaption(kicker, title, detail = '', position = 'top') {
  await page.evaluate(({ kicker, title, detail, position }) => {
    const copy = document.getElementById('promo-copy');
    copy.classList.toggle('is-bottom', position === 'bottom');
    copy.querySelector('.promo-kicker').textContent = kicker;
    copy.querySelector('.promo-title').textContent = title;
    copy.querySelector('.promo-detail').textContent = detail;
    copy.querySelector('.promo-detail').style.display = detail ? '' : 'none';
    requestAnimationFrame(() => copy.classList.add('is-visible'));
  }, { kicker, title, detail, position });
  await wait(450);
}

async function hideCaption() {
  await page.evaluate(() => document.getElementById('promo-copy').classList.remove('is-visible'));
  await wait(430);
}

async function holdKeys(keys) {
  for (const key of keys) await page.keyboard.down(key);
}

async function releaseKeys(keys) {
  for (const key of keys) await page.keyboard.up(key);
}

async function orbitCamera(horizontalPixels) {
  const canvas = page.locator('#game canvas');
  await canvas.hover({ position: { x: 620, y: 360 } });
  await page.mouse.down();
  await page.mouse.move(620 + horizontalPixels, 360, { steps: 20 });
  await page.mouse.up();
  await wait(420);
}

// Let the animated boot screen resolve into the game's illustrated opening card.
await wait(1_550);
await showCaption(
  'A procedural survival game',
  'Survive the world. Shape the species.',
  'One organism. One blank genome. A living ecosystem.',
  'bottom',
);
await wait(2_350);
await hideCaption();

await page.click('#start-button');
await page.evaluate(() => {
  if (window.__EVOLUTION_ARENA__.state.sound) document.getElementById('sound-button').click();
});
await wait(650);

await showCaption(
  'One life in a changing world',
  'Explore. Feed. Stay alive.',
  'Gather luminous food while energy, warmth, weather, and terrain keep changing.',
);
await holdKeys(['KeyW', 'KeyD', 'ShiftLeft']);
await wait(580);
await page.keyboard.press('Space');
await wait(1_080);
await releaseKeys(['KeyW', 'KeyD', 'ShiftLeft']);
await wait(850);
await hideCaption();

await page.evaluate(() => window.__EVOLUTION_ARENA__.changeWeather('storm'));
await showCaption(
  'Natural selection is hunting',
  'Run, hide, leap—or bite back.',
  'Predators track movement, while storms make shelter and body design matter.',
);
await holdKeys(['KeyD', 'ShiftLeft']);
await wait(2_180);
await releaseKeys(['KeyD']);
await orbitCamera(365);
await holdKeys(['KeyW']);
await wait(760);
await page.keyboard.press('KeyE');
await wait(520);
await page.keyboard.press('KeyE');
await wait(620);
await releaseKeys(['KeyW', 'ShiftLeft']);
await wait(520);
await hideCaption();

await page.evaluate(() => window.__EVOLUTION_ARENA__.showMutation());
await wait(720);
const mutationChoices = page.locator('.mutation-choice');
await mutationChoices.first().waitFor({ state: 'visible' });
const wingsChoice = page.locator('.mutation-choice', { hasText: 'Glide Wings' });
const mutationChoice = await wingsChoice.count() ? wingsChoice.first() : mutationChoices.first();
await mutationChoice.hover();
await showCaption(
  'You choose what the lineage tries next',
  'Every strength has a cost.',
  '',
  'bottom',
);
await wait(3_250);
await hideCaption();

await mutationChoice.click();
await wait(950);
await orbitCamera(-365);
await page.evaluate(() => window.__EVOLUTION_ARENA__.changeWeather('clear'));

await showCaption(
  'Your choices become the body',
  'Adaptations stack across generations.',
  'New abilities open new routes—but their tradeoffs reshape every survival decision.',
);
await holdKeys(['KeyW', 'KeyD', 'ShiftLeft', 'Space']);
await wait(2_550);
await releaseKeys(['Space', 'KeyW', 'KeyD', 'ShiftLeft']);
await wait(950);
await hideCaption();

await page.evaluate(() => document.getElementById('promo-end').classList.add('is-visible'));
await wait(3_600);

await context.close();
await video.saveAs(sourceVideo);
const temporaryVideo = await video.path();
if (temporaryVideo !== sourceVideo) await unlink(temporaryVideo).catch(() => {});
await browser.close();

if (pageErrors.length) {
  throw new Error(`The capture encountered page errors:\n${pageErrors.join('\n')}`);
}

console.log(sourceVideo);
