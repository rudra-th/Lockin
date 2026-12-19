/* Lockin shared core — study-only YouTube.
 *
 * The rule is a list plus YouTube's own label. A watch page is study when its
 * channel is on the list, or when YouTube labels the video Education, and the
 * video is at least the floor long. A Short is never study, even from a
 * channel on the list.
 *
 * The content script reads exactly four things: the path, the href of a
 * channel link, the player's duration number, and the `meta[itemprop="genre"]`
 * label. It never reads a title, a description, a comment, search text or an
 * input. Every unknown fails open: a page whose channel and category cannot be
 * read is left alone rather than blanked.
 *
 * Pure: no chrome, no DOM. The worker owns the list; the script owns the DOM.
 */

export const STUDY_REVIEWED_AT = '2026-11-23';
export const STUDY_CHANNEL_LIMIT = 400;
export const STUDY_FLOOR_MIN = 4;
export const STUDY_FLOOR_MAX = 30;

/* Bumped when the shipped list grows. A stored list older than this is merged
   with the shipped list once, so an upgrade does not leave the old, short list
   in place forever. After that the user can remove any entry again. */
export const STUDY_LIST_VERSION = 2;

/* YouTube's own category label. It is set by the creator, not by us, so it is
   a second key rather than a classifier: a video is study when its channel is
   on the list, or when YouTube labels it Education and it clears the floor. */
export const STUDY_CATEGORY = 'Education';

/* Handles are the stable, human-readable form YouTube puts in a channel link.
   The list is shipped in the package on purpose: a downloaded list is remote
   code by another name.

   This is a floor, not the whole rule: any video YouTube labels Education is
   allowed too. The list exists for channels whose uploads are not labelled, so
   a lecture is never gated just because its creator left the category blank. */
export const STUDY_CHANNELS = Object.freeze([
  /* ---- foundations, maths and science ---- */
  '@khanacademy',
  '@mitocw',
  '@crashcourse',
  '@3blue1brown',
  '@teded',
  '@ted',
  '@tedx',
  '@openstax',
  '@coursera',
  '@edx',
  '@udacity',
  '@stanfordonline',
  '@harvard',
  '@yale',
  '@princeton',
  '@cambridgeuniversity',
  '@oxforduniversity',
  '@nptelhrd',
  '@nptel',
  '@swayam',
  '@numberphile',
  '@computerphile',
  '@mathologer',
  '@standupmaths',
  '@blackpenredpen',
  '@brianmclogan',
  '@nancypi',
  '@misterwootube',
  '@mathantics',
  '@professordaveexplains',
  '@drtreforbazett',
  '@themathsorcerer',
  '@statquest',
  '@patrickjmt',
  '@professorleonard',
  '@theorganicchemistrytutor',
  '@organicchemistrytutor',
  '@tylerdewitt',
  '@chemistnate',
  '@melissamaribel',
  '@periodicvideos',
  '@nilered',
  '@nileblue',
  '@waynebreslyn',
  '@bozemanscience',
  '@amoebasisters',
  '@scishow',
  '@scishowspace',
  '@scishowpsych',
  '@minuteearth',
  '@minutephysics',
  '@pbsspacetime',
  '@pbseons',
  '@fermilab',
  '@physicsgirl',
  '@arvinash',
  '@eugenekhutoryansky',
  '@thescienceasylum',
  '@upandatom',
  '@lookingglassuniverse',
  '@drphysicsa',
  '@domainofscience',
  '@theroyalinstitution',
  '@itsokaytobesmart',
  '@veritasium',
  '@kurzgesagt',
  '@smartereveryday',
  '@welchlabs',
  '@pbsinfiniteseries',
  '@drbecky',
  '@nasagoddard',
  '@nasa',
  '@geographynow',
  '@simplehistory',

  /* ---- medicine and health ---- */
  '@ninjanerd',
  '@armandohasudungan',
  '@osmosis',
  '@medcram',
  '@strongmed',
  '@zerotofinals',
  '@geekymedics',
  '@drnajeeblectures',

  /* ---- engineering and computer science ---- */
  '@freecodecamp',
  '@cs50',
  '@thecodingtrain',
  '@fireship',
  '@networkchuck',
  '@thenewboston',
  '@traversymedia',
  '@programmingwithmosh',
  '@academind',
  '@javascriptmastery',
  '@bradtraversy',
  '@coreyms',
  '@sentdex',
  '@keithgalli',
  '@techwithtim',
  '@neetcode',
  '@takeuforward',
  '@striver',
  '@striver_79',
  '@abdul_bari',
  '@mycodeschool',
  '@jennyslectures',
  '@nesoacademy',
  '@gatesmashers',
  '@knowledgegate',
  '@education4u',
  '@5minutesengineering',
  '@lastmomenttuitions',
  '@lastmomenttutorials',
  '@tutorialspoint',
  '@telusko',
  '@programmingknowledge',
  '@simplilearn',
  '@edureka',
  '@intellipaat',
  '@greatlearning',
  '@scaler',
  '@chaiaurcode',
  '@hiteshchoudhary',
  '@hiteshcodelab',
  '@piyushgargdev',
  '@akshaymarch7',
  '@namastedev',
  '@sheryians',
  '@codewithharry',
  '@apnacollege',
  '@lovebabbar',
  '@gauravsen',
  '@allaboutelectronics',
  '@theengineeringmindset',
  '@realengineering',
  '@googledevelopers',
  '@androiddevelopers',
  '@googlecloudtech',
  '@microsoftdeveloper',
  '@awsdevelopers',
  '@python',
  '@nodejs',
  '@reactjs',
  '@vuejs',
  '@flutterdev',
  '@firebase',
  '@github',
  '@joshstarmer',

  /* ---- Indian school, JEE, NEET and competitive exams ---- */
  '@physicswallah',
  '@pw-jeewallah',
  '@pw-neetwallah',
  '@pw-foundation',
  '@pwskills',
  '@pwonlyias',
  '@physicsgalaxy',
  '@eduniti',
  '@mohittyagi',
  '@drgajendrapurohit',
  '@nehaagrawal',
  '@apnikaksha',
  '@esaral',
  '@mathongo',
  '@seeppahuja',
  '@garimagoel',
  '@anandmani',
  '@vedantu',
  '@vedantujee',
  '@vedantuneet',
  '@vedantumath',
  '@vedantuclass910',
  '@vedantu9_10',
  '@vedantutelugu',
  '@vedantutamil',
  '@vedantumalayalam',
  '@vedantukannada',
  '@unacademy',
  '@unacademyjee',
  '@unacademyneet',
  '@unacademyupsc',
  '@unacademygate',
  '@unacademyca',
  '@allencareerinstitute',
  '@aakashinstitute',
  '@aakashbyjus',
  '@byjus',
  '@byjusclasses',
  '@toppr',
  '@doubtnut',
  '@magnetbrains',
  '@magnetbrainseducation',
  '@infinitylearn',
  '@infinitylearn_neet',
  '@nexttoppers',
  '@shobhitnirwan',
  '@digrajsinghrajput',
  '@dearsir',
  '@englishconnection',
  '@rajatarora',

  /* ---- UPSC, state exams and general studies ---- */
  '@studyiqeducation',
  '@drishtiias',
  '@drishtiiasvideos',
  '@visionias',
  '@rauias',
  '@sleepyclasses',
  '@vajiramias',
  '@insightsias',
  '@iasbaba',
  '@clearias',
  '@mrunal',
  '@sudarshangurjar',
  '@adda247',
  '@wifistudy',
  '@exampur',
  '@careerwill',
  '@gaganpratap',
  '@sscadda',
  '@rakeshyadav',
  '@feelfreetolearn',
  '@careerride',

  /* ---- English and languages ---- */
  '@bbclearningenglish',
  '@englishwithlucy',
  '@linguamarina',
  '@mmmenglish',
  '@engvid',
  '@englishclass101',
  '@duolingo',
  '@japanesepod101',
  '@chineseclass101',
  '@koreanclass101',
  '@spanishdict',
  '@frenchpod101',
  '@germanpod101',
  '@italianpod101',
  '@russianpod101',
  '@arabicpod101',
  '@hindipod101',

  /* ---- humanities, economics and law ---- */
  '@economicsexplained',
  '@marginalrevolutionuniversity',
  '@overlysarcasticproductions',
  '@historiacivilis',
  '@kingsandgenerals',
  '@extracredits',
  '@philosophytube',
  '@finologylegal',
  '@lawsikho',

  /* ---- test prep ---- */
  '@theprincetonreview',
  '@gmatclub',
  '@manhattanprep',
  '@magoosh',
]);

export const STUDY_DEFAULTS = Object.freeze({
  youtube: false,
  floorMin: STUDY_FLOOR_MIN,
  channels: STUDY_CHANNELS,
});

/** A channel link or a typed handle → one stable key, or '' when it is not a
 *  channel at all. `/watch`, `/shorts`, `/results` and friends return ''. */
export function channelKey(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  let path = text;
  try {
    if (/^https?:\/\//i.test(text)) path = new URL(text).pathname;
  } catch (_) {
    return '';
  }
  path = path.replace(/[?#].*$/, '');

  const handle = path.match(/(?:^|\/)(@[A-Za-z0-9._-]{1,})/);
  if (handle) return handle[1].toLowerCase();

  const channel = path.match(/(?:^|\/)channel\/(UC[A-Za-z0-9_-]{8,})/i);
  if (channel) return `channel:${channel[1].toLowerCase()}`;

  const named = path.match(/(?:^|\/)(c|user)\/([A-Za-z0-9._-]{1,})/i);
  if (named) return `${named[1].toLowerCase()}:${named[2].toLowerCase()}`;

  return '';
}

/** Dedupe, normalise, cap. A bad entry is dropped, not thrown. */
export function normalizeChannels(raw, limit = STUDY_CHANNEL_LIMIT) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const key = channelKey(entry);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= limit) break;
  }
  return out;
}

/** The state shape the worker stores and the script reads. */
export function normalizeStudy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const floor = Number(src.floorMin);
  const stored = Array.isArray(src.channels) ? src.channels : [];
  const listVersion = Number(src.listVersion) || 0;
  /* One-time growth: a list saved before this build is merged with the shipped
     list once. After that the stored version wins and removals stick. */
  const seed = listVersion >= STUDY_LIST_VERSION
    ? (stored.length ? stored : STUDY_CHANNELS)
    : [...STUDY_CHANNELS, ...stored];
  const channels = normalizeChannels(seed);
  return {
    youtube: src.youtube === true,
    floorMin: Number.isFinite(floor)
      ? Math.max(STUDY_FLOOR_MIN, Math.min(STUDY_FLOOR_MAX, Math.round(floor)))
      : STUDY_FLOOR_MIN,
    channels,
    listVersion: STUDY_LIST_VERSION,
  };
}

export function isStudyChannel(key, channels) {
  if (!key) return false;
  return (Array.isArray(channels) ? channels : []).includes(String(key).toLowerCase());
}

/** Add one channel, newest last, never past the cap. */
export function addStudyChannel(channels, raw) {
  const key = channelKey(raw);
  const list = normalizeChannels(channels);
  if (!key || list.includes(key)) return list;
  return [...list, key].slice(-STUDY_CHANNEL_LIMIT);
}

export function removeStudyChannel(channels, raw) {
  const key = channelKey(raw);
  return normalizeChannels(channels).filter((entry) => entry !== key);
}

/**
 * What to do with a YouTube page.
 *
 *   block  → leave now (a Short)
 *   gate   → cover the player; the video is not study
 *   filter → keep the page, hide the shelves a search cannot vouch for
 *   browse → a feed or channel page; hide the shelves
 *   allow  → leave the page alone
 *
 * A watch page is study when its channel is on the list **or** YouTube labels
 * it `Education`, as long as it clears the floor. Both keys are absent on
 * purpose: an unknown channel and an unknown category fail open, so a page
 * that cannot be read is never accused of being a distraction.
 *
 * `durationSec` is 0 when unknown, and unknown clears the floor.
 */
export function studyVerdict({
  pathname = '/',
  channel = '',
  channels = [],
  category = '',
  durationSec = 0,
  floorMin = STUDY_FLOOR_MIN,
} = {}) {
  const path = String(pathname || '/');
  if (/^\/shorts(?:\/|$)/.test(path) || /^\/clip(?:\/|$)/.test(path)) {
    return { action: 'block', reason: 'shorts' };
  }
  const floor = Math.max(STUDY_FLOOR_MIN, Math.min(STUDY_FLOOR_MAX, Number(floorMin) || STUDY_FLOOR_MIN)) * 60;
  const allowed = isStudyChannel(channel, channels);
  const labelled = String(category || '').trim().toLowerCase() === STUDY_CATEGORY.toLowerCase();
  const longEnough = !(Number(durationSec) > 0) || Number(durationSec) >= floor;

  if (/^\/watch(?:\/|$)/.test(path) || /^\/live(?:\/|$)/.test(path)) {
    if (!longEnough) return { action: 'gate', reason: 'short' };
    if (allowed) return { action: 'allow', reason: 'study' };
    if (labelled) return { action: 'allow', reason: 'category' };
    if (!channel && !category) return { action: 'allow', reason: 'unknown-channel' };
    return { action: 'gate', reason: channel ? 'channel' : 'category' };
  }

  if (/^\/results(?:\/|$)/.test(path)) return { action: 'filter', reason: 'search' };
  if (path === '/' || /^\/feed(?:\/|$)/.test(path)) return { action: 'browse', reason: 'home' };
  if (/^\/(?:@|channel\/|c\/|user\/)/.test(path)) {
    return channel && !allowed
      ? { action: 'gate', reason: 'channel-page' }
      : { action: 'browse', reason: 'channel' };
  }
  return { action: 'allow', reason: 'other' };
}

/* The CSS the content script turns on with one attribute. Every rule hides a
   named shelf, never `html`, `body` or the player root. */
export const STUDY_SELECTORS = Object.freeze([
  'ytd-reel-shelf-renderer',
  'ytd-rich-shelf-renderer[is-shorts]',
  'ytd-reel-item-renderer',
  'ytd-shorts-lockup-view-model',
  'ytm-reel-shelf-renderer',
  'ytd-guide-entry-renderer a[title="Shorts"]',
  'ytd-mini-guide-entry-renderer a[title="Shorts"]',
  'ytd-browse[page-subtype="home"] #contents',
  'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer',
  '#secondary #related',
  'ytd-watch-next-secondary-results-renderer',
  '#comments',
  'ytd-comments',
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"]',
  'ytd-endscreen-element-renderer',
  '.ytp-endscreen-content',
  '.ytp-ce-element',
  'ytd-search ytd-reel-shelf-renderer',
]);

export function studyCss(selectors = STUDY_SELECTORS) {
  return `${(Array.isArray(selectors) ? selectors : [])
    .map((selector) => `html[data-lockin-study="on"] ${selector}`)
    .join(',\n')} {\n  display: none !important;\n}\n`;
}

/** A human line for the panel and options. */
export function studySummary(study) {
  const clean = normalizeStudy(study);
  if (!clean.youtube) return 'off';
  return `${clean.channels.length} channel${clean.channels.length === 1 ? '' : 's'} · ${clean.floorMin} min floor`;
}
