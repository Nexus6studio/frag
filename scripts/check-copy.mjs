// Press and guide copy from the audit. Fetches a deployed origin and checks
// the nine strings on the page that owns them.
//
// Usage: node scripts/check-copy.mjs https://<preview-or-prod>
// Example: node scripts/check-copy.mjs https://white-sky-0d176bd0f-<PR>.eastus2.5.azurestaticapps.net

const origin = (process.argv[2] ?? "").replace(/\/$/, "");
if (!origin.startsWith("http://") && !origin.startsWith("https://")) {
  console.error("usage: node scripts/check-copy.mjs https://<base>");
  process.exit(2);
}

const HOME_TITLE = "FRAG — free cyberpunk browser FPS";
const PRESS_TITLE = "FRAG — press";
const PRESS_DESCRIPTION =
  "FRAG is a free first-person shooter that runs in a desktop browser, with nothing to install.";
const PRESS_PITCH =
  `${PRESS_DESCRIPTION} You take a flechette carbine into the Atrium or the Coolant Yard and fight until you drop.`;
const FAQ_ANSWER = "No. FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.";
const SOURCE_URL = "https://github.com/Nexus6studio/frag";

const failures = [];

function check(name, ok, detail = "") {
  const line = `${ok ? "ok" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`;
  console.log(line);
  if (!ok) failures.push(line);
}

function meta(html, attr, key) {
  const forward = new RegExp(`<meta\\s[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, "i");
  const reverse = new RegExp(`<meta\\s[^>]*content="([^"]*)"[^>]*${attr}="${key}"`, "i");
  const match = html.match(forward) ?? html.match(reverse);
  return match ? match[1] : "";
}

async function get(pathname) {
  const url = `${origin}${pathname}`;
  const response = await fetch(url);
  const body = await response.text();
  console.log(`fetched ${response.status} ${url} (${body.length} bytes)`);
  check(`${pathname} status 200`, response.status === 200, String(response.status));
  return body;
}

const home = await get("/");
const press = await get("/press/");
const guide = await get("/guide/");

const faq = guide.split('<section id="faq">')[1]?.split("</section>")[0] ?? "";
check(
  "1 guide faq answer",
  faq.includes(`<h3>Does it work on a phone or tablet?</h3><p>${FAQ_ANSWER}</p>`),
);
check("1 guide old faq answer gone", !faq.includes("It needs a keyboard and mouse."));

check(
  "2 press source row",
  press.includes(`<dt>Source</dt><dd><a href="${SOURCE_URL}">${SOURCE_URL}</a></dd>`),
);

check("3 guide levels heading", guide.includes("<h2>Levels</h2>"));
check("3 guide arenas heading gone", !guide.includes("<h2>Arenas</h2>") && !guide.includes(">Arenas<"));

check("4 press description", meta(press, "name", "description") === PRESS_DESCRIPTION, meta(press, "name", "description"));
check("4 press og:description", meta(press, "property", "og:description") === PRESS_DESCRIPTION);
check("4 press twitter:description", meta(press, "name", "twitter:description") === PRESS_DESCRIPTION);
check("4 press meta is not the long pitch", meta(press, "name", "description") !== PRESS_PITCH);
check("4 press visible pitch kept", press.includes(PRESS_PITCH));

check("5 home og:title", meta(home, "property", "og:title") === HOME_TITLE, meta(home, "property", "og:title"));
check("5 home twitter:title", meta(home, "name", "twitter:title") === HOME_TITLE, meta(home, "name", "twitter:title"));
check("5 home title tag unchanged", home.includes(`<title>${HOME_TITLE}</title>`));
check("5 home old og:title gone", meta(home, "property", "og:title") !== "FRAG");
check("5 press og:title", meta(press, "property", "og:title") === PRESS_TITLE, meta(press, "property", "og:title"));
check("5 press twitter:title", meta(press, "name", "twitter:title") === PRESS_TITLE, meta(press, "name", "twitter:title"));
check("5 press title tag unchanged", press.includes(`<title>${PRESS_TITLE}</title>`));
check("5 press old og:title gone", meta(press, "property", "og:title") !== "FRAG");

check(
  "6 press levels",
  press.includes("<dt>Levels</dt><dd>the Atrium and the Coolant Yard</dd>"),
);
check("6 press old levels gone", !press.includes("Atrium and Coolant Yard"));

check("7 guide atrium", guide.includes("<p>The Atrium. An enclosed arena"));
check("7 guide coolant yard", guide.includes("<p>The Coolant Yard. An open rooftop"));
check("7 guide old atrium lead gone", !guide.includes(">Atrium. An enclosed arena"));
check("7 guide old yard lead gone", !guide.includes(">Coolant Yard. An open rooftop"));
check("7 guide same arena line kept", guide.includes("plays the same arena that day"));

check("8 home aria-label", home.includes('aria-label="FRAG title screen"'));
check("8 home old aria-label gone", !home.includes('aria-label="Title"'));

check("9 press developer", press.includes("<dt>Developer</dt><dd>Nexus6Studio</dd>"));
check("9 press no spaced studio name", !press.includes("Nexus 6") && !press.includes("Nexus6 Studio"));
check("9 press no contact row", !/<dt>\s*Contact\s*<\/dt>/i.test(press) && !/mailto:/i.test(press));

if (failures.length > 0) {
  console.error(`copy check failed: ${failures.length}`);
  process.exit(1);
}
console.log(`copy check passed for ${origin}`);
