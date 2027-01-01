import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  RUN_CARD_HEIGHT,
  RUN_CARD_WIDTH,
  SAVE_CARD_LABEL,
  SAVED_LABEL,
  downloadRunCard,
  formatRunCard,
  renderRunCard,
  runCardFilename,
  saveCardVisible,
} from "../src/run-card.ts";
import { recapClickAction, recapEnterAction, recapTarget, recapTargetAt } from "../src/hud/model.ts";

function recordingCanvas() {
  const texts = [];
  const fills = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext(type) {
      if (type !== "2d") return null;
      return ctx;
    },
    toBlob: undefined,
  };
  const ctx = {
    canvas,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    fillRect(x, y, w, h) {
      fills.push({ x, y, w, h, color: String(this.fillStyle) });
    },
    strokeRect(x, y, w, h) {
      fills.push({ x, y, w, h, color: String(this.strokeStyle), stroke: true });
    },
    beginPath() {},
    rect() {},
    fill() {},
    stroke() {},
    moveTo() {},
    lineTo() {},
    save() {},
    restore() {},
    fillText(text, x, y) {
      texts.push(String(text));
      const size = Number(/(\d+)px/.exec(String(this.font))?.[1] ?? 0);
      fills.push({ text: String(text), x, y, size, top: y - size / 2, bottom: y + size / 2 });
    },
    measureText(text) {
      return { width: String(text).length * 12 };
    },
  };
  return { canvas, ctx, texts, fills };
}

test("filename is frag-run-<level>-w<wave>-<frags>f.png", () => {
  assert.equal(runCardFilename("atrium", 6, 42), "frag-run-atrium-w6-42f.png");
  assert.equal(runCardFilename("yard", 4, 19), "frag-run-yard-w4-19f.png");
});

test("Save card is shown only when the run counts", () => {
  assert.equal(SAVE_CARD_LABEL, "Save card");
  assert.equal(SAVED_LABEL, "Saved");
  assert.equal(saveCardVisible({ wave: 1, frags: 0, time: 12 }), false);
  assert.equal(saveCardVisible({ wave: 1, frags: 1, time: 0 }), true);
});

test("save card frag counts read 1 frag and N frags for Standard, Daily, and Weekly", () => {
  assert.equal(formatRunCard({ level: "atrium", wave: 1, frags: 1, time: 5 }).frags, "1 frag");
  assert.equal(formatRunCard({ level: "atrium", wave: 2, frags: 2, time: 5 }).frags, "2 frags");
  assert.equal(
    formatRunCard({
      level: "yard",
      wave: 2,
      frags: 1,
      time: 5,
      daily: "2026-12-21",
      mutatorName: "Low Grav",
      streak: 1,
    }).frags,
    "1 frag",
  );
  const weekly = formatRunCard({
    level: "atrium",
    wave: 1,
    frags: 1,
    time: 5,
    weekly: { week: "2027-W01", rounds: [1, 0, 0], total: 1 },
  });
  assert.equal(weekly.frags, "1 frag");
  assert.equal(weekly.weeklyRounds, "Round 1 · 1 frag · Round 2 · 0 frags · Round 3 · 0 frags");
});

test("weekly save card round line stays inside the inner panel", () => {
  const drawn = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext(type) {
      if (type !== "2d") return null;
      return {
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
        font: "700 36px sans-serif",
        textAlign: "center",
        textBaseline: "middle",
        fillRect() {},
        strokeRect() {},
        fillText(text, x) {
          drawn.push({ text: String(text), x, width: this.measureText(String(text)).width });
        },
        measureText(text) {
          const size = Number((this.font.match(/(\d+)px/) ?? [])[1] ?? 36);
          return { width: String(text).length * size * 0.62 };
        },
      };
    },
  };
  renderRunCard(canvas, formatRunCard({
    level: "yard",
    wave: 3,
    frags: 120,
    time: 12,
    weekly: { week: "2027-W01", rounds: [40, 40, 40], total: 120 },
  }));
  const rounds = drawn.find((row) => row.text.includes("Round 1"));
  assert.ok(rounds, "weekly rounds line missing");
  const left = rounds.x - rounds.width / 2;
  const right = rounds.x + rounds.width / 2;
  assert.ok(left >= 48, `round line left ${left}`);
  assert.ok(right <= 1152, `round line right ${right}`);
});

test("free-play run with no medal formats the core stats and omits extras", () => {
  const card = formatRunCard({
    level: "atrium",
    wave: 3,
    frags: 8,
    time: 95,
    medal: null,
  });
  assert.equal(card.wordmark, "FRAG");
  assert.equal(card.studio, "Nexus6Studio");
  assert.equal(card.level, "Atrium");
  assert.equal(card.wave, "WAVE 3");
  assert.equal(card.frags, "8 frags");
  assert.equal(card.clock, "01:35");
  assert.equal(card.medal, null);
  assert.equal(card.daily, null);
  assert.equal(card.mutator, null);
  assert.equal(card.streak, null);
  assert.equal(card.challenge, null);
  assert.equal(card.contracts, null);
  assert.equal(card.footer, "frag.n6s.ai");
});

test("the save card adds the contracts count and keeps 1 frag wording", () => {
  const card = formatRunCard({ level: "atrium", wave: 1, frags: 1, time: 5, contracts: true });
  assert.equal(card.frags, "1 frag");
  assert.equal(card.contracts, null);
  const shown = { ...card, contracts: "Contracts 0 of 24" };
  const { canvas, texts } = recordingCanvas();
  renderRunCard(canvas, shown);
  assert.equal(texts.includes("Contracts 0 of 24"), true);
  assert.equal(texts.includes("1 frag"), true);
});

test("free-play Gold run stamps GOLD", () => {
  const card = formatRunCard({
    level: "atrium",
    wave: 8,
    frags: 60,
    time: 240,
    medal: "gold",
  });
  assert.equal(card.medal, "GOLD");
  assert.equal(card.medalColor, "#f0c36a");
  assert.equal(card.frags, "60 frags");
  assert.equal(card.daily, null);
  assert.equal(card.challenge, null);
});

test("Daily run names the UTC day, mutator, and streak", () => {
  const card = formatRunCard({
    level: "yard",
    wave: 4,
    frags: 19,
    time: 158,
    medal: "bronze",
    daily: "2026-12-21",
    mutatorName: "Low Grav",
    streak: 3,
  });
  assert.equal(card.level, "Coolant Yard");
  assert.equal(card.daily, "Daily · 2026-12-21 · Low Grav");
  assert.equal(card.mutator, null);
  assert.equal(card.streak, "Streak 3");
  assert.equal(card.medal, "BRONZE");
  assert.equal(card.medalColor, "#f5a623");
});

test("Daily streak is omitted below 1", () => {
  const card = formatRunCard({
    level: "atrium",
    wave: 2,
    frags: 4,
    time: 40,
    daily: "2026-12-21",
    mutatorName: "Glass Cannon",
    streak: 0,
  });
  assert.equal(card.daily, "Daily · 2026-12-21 · Glass Cannon");
  assert.equal(card.mutator, null);
  assert.equal(card.streak, null);
  const painted = recordingCanvas();
  renderRunCard(painted.canvas, card);
  assert.equal(painted.texts.filter((text) => text.includes("Glass Cannon")).length, 1);
});

test("Save card paints one mutator label for a free-play mutator", () => {
  const card = formatRunCard({
    level: "atrium",
    wave: 2,
    frags: 4,
    time: 40,
    mutatorName: "Glass Cannon",
  });
  assert.equal(card.daily, null);
  assert.equal(card.mutator, "Glass Cannon");
  const painted = recordingCanvas();
  renderRunCard(painted.canvas, card);
  assert.equal(painted.texts.filter((text) => text.includes("Glass Cannon")).length, 1);
});

test("challenge beaten run includes Challenge beaten", () => {
  const card = formatRunCard({
    level: "atrium",
    wave: 4,
    frags: 19,
    time: 158,
    challengeBeaten: true,
  });
  assert.equal(card.challenge, "Challenge beaten");
  assert.equal(card.daily, null);
});

function lineBoxes(painted, medal) {
  const boxes = [];
  for (const fill of painted.fills) {
    if (fill.stroke && fill.h <= 48) boxes.push({ text: "medal", top: fill.y, bottom: fill.y + fill.h });
    else if (fill.text && fill.text !== medal) boxes.push({ text: fill.text, top: fill.top, bottom: fill.bottom });
  }
  return boxes;
}

function assertCardStack(label, fields) {
  const painted = recordingCanvas();
  renderRunCard(painted.canvas, fields);
  const boxes = lineBoxes(painted, fields.medal);
  const footer = boxes.find((box) => box.text === "frag.n6s.ai");
  assert.ok(footer, `${label} missing footer`);
  const lowerNames = new Set(
    [fields.medal, fields.daily, fields.mutator, fields.streak, fields.challenge, fields.contracts, "frag.n6s.ai"].filter(Boolean),
  );
  const lower = boxes.filter((box) => lowerNames.has(box.text) || box.text === "medal");
  lower.sort((a, b) => a.top - b.top);
  for (let i = 1; i < lower.length; i += 1) {
    assert.ok(lower[i].top >= lower[i - 1].bottom, `${label} overlap ${lower[i - 1].text} / ${lower[i].text}`);
  }
  for (const box of lower) {
    if (box.text === "frag.n6s.ai") continue;
    assert.ok(box.bottom <= footer.top, `${label} ${box.text} hits the footer`);
  }
}

test("every save card type keeps lower lines apart and above the footer", () => {
  const contracts = "Contracts 3 of 24";
  assertCardStack("standard", {
    ...formatRunCard({ level: "atrium", wave: 3, frags: 8, time: 95 }),
    contracts,
  });
  assertCardStack("Daily", {
    ...formatRunCard({
      level: "yard",
      wave: 4,
      frags: 19,
      time: 158,
      daily: "2026-12-21",
      mutatorName: "Low Grav",
      streak: 3,
    }),
    contracts,
  });
  assertCardStack("Daily medal", {
    ...formatRunCard({
      level: "yard",
      wave: 4,
      frags: 19,
      time: 158,
      medal: "bronze",
      daily: "2026-12-21",
      mutatorName: "Low Grav",
      streak: 3,
    }),
    contracts,
  });
  assertCardStack("Daily challenge", {
    ...formatRunCard({
      level: "atrium",
      wave: 6,
      frags: 40,
      time: 180,
      medal: "gold",
      daily: "2026-12-21",
      mutatorName: "Low Grav",
      streak: 4,
      challengeBeaten: true,
    }),
    contracts,
  });
  assertCardStack("Weekly", {
    ...formatRunCard({
      level: "atrium",
      wave: 1,
      frags: 12,
      time: 5,
      medal: "silver",
      weekly: { week: "2027-W01", rounds: [4, 5, 3], total: 12 },
    }),
    contracts,
  });
});

test("renderer paints a 1200x630 card with the formatted fields", () => {
  const cases = [
    {
      input: { level: "atrium", wave: 3, frags: 8, time: 95, medal: null },
      expect: ["FRAG", "Nexus6Studio", "Atrium", "WAVE 3", "8 frags", "01:35", "frag.n6s.ai"],
      omit: ["GOLD", "BRONZE", "SILVER", "Daily ·", "Streak", "Challenge beaten"],
    },
    {
      input: { level: "atrium", wave: 8, frags: 60, time: 240, medal: "gold" },
      expect: ["FRAG", "Atrium", "WAVE 8", "60 frags", "04:00", "GOLD", "frag.n6s.ai"],
      omit: ["Daily ·", "Challenge beaten"],
    },
    {
      input: {
        level: "yard",
        wave: 4,
        frags: 19,
        time: 158,
        medal: "bronze",
        daily: "2026-12-21",
        mutatorName: "Low Grav",
        streak: 3,
      },
      expect: [
        "Coolant Yard",
        "WAVE 4",
        "19 frags",
        "02:38",
        "BRONZE",
        "Daily · 2026-12-21 · Low Grav",
        "Streak 3",
        "frag.n6s.ai",
      ],
      omit: ["Challenge beaten", "GOLD"],
    },
    {
      input: { level: "atrium", wave: 4, frags: 19, time: 158, challengeBeaten: true },
      expect: ["Atrium", "19 frags", "Challenge beaten", "frag.n6s.ai"],
      omit: ["Daily ·", "Streak", "GOLD"],
    },
  ];

  for (const row of cases) {
    const { canvas, texts, fills } = recordingCanvas();
    const card = formatRunCard(row.input);
    renderRunCard(canvas, card);
    assert.equal(canvas.width, RUN_CARD_WIDTH);
    assert.equal(canvas.height, RUN_CARD_HEIGHT);
    assert.equal(RUN_CARD_WIDTH, 1200);
    assert.equal(RUN_CARD_HEIGHT, 630);
    const painted = texts.join("\n");
    for (const field of row.expect) {
      assert.equal(painted.includes(field), true, `missing ${field} in ${painted}`);
    }
    for (const field of row.omit) {
      assert.equal(painted.includes(field), false, `unexpected ${field} in ${painted}`);
    }
    const colors = fills.filter((fill) => fill.color).map((fill) => fill.color.toLowerCase());
    assert.equal(colors.includes("#0a0b10"), true, "void background missing");
    assert.equal(colors.includes("#14151c"), true, "panel plate missing");
    assert.equal(colors.includes("#00e5ff"), true, "cyan missing");
    assert.equal(colors.includes("#ff2e9f"), true, "magenta missing");
  }
});

test("download uses toBlob, clicks a named anchor, and revokes the object URL", async () => {
  const clicks = [];
  const revoked = [];
  const canvas = {
    toBlob(callback, type) {
      assert.equal(type, "image/png");
      callback(new Blob(["png"], { type: "image/png" }));
    },
  };
  const result = await downloadRunCard(canvas, "frag-run-atrium-w6-42f.png", {
    createObjectURL() {
      return "blob:frag-card";
    },
    revokeObjectURL(url) {
      revoked.push(url);
    },
    clickDownload(href, name) {
      clicks.push({ href, name });
    },
    revokeDelayMs: 0,
  });
  assert.equal(result, "saved");
  assert.deepEqual(clicks, [{ href: "blob:frag-card", name: "frag-run-atrium-w6-42f.png" }]);
  assert.deepEqual(revoked, ["blob:frag-card"]);
});

test("download keeps the object URL until the delay elapses", async () => {
  const revoked = [];
  const canvas = {
    toBlob(callback) {
      callback(new Blob(["png"], { type: "image/png" }));
    },
  };
  const result = await downloadRunCard(canvas, "frag-run-atrium-w6-42f.png", {
    createObjectURL() {
      return "blob:frag-card";
    },
    revokeObjectURL(url) {
      revoked.push(url);
    },
    clickDownload() {},
    revokeDelayMs: 30,
  });
  assert.equal(result, "saved");
  assert.deepEqual(revoked, []);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(revoked, ["blob:frag-card"]);
});

test("missing or failing toBlob degrades without throwing", async () => {
  assert.equal(await downloadRunCard({}, "frag-run-atrium-w1-1f.png"), "failed");
  assert.equal(
    await downloadRunCard(
      {
        toBlob() {
          throw new Error("blocked");
        },
      },
      "frag-run-atrium-w1-1f.png",
    ),
    "failed",
  );
  assert.equal(
    await downloadRunCard(
      {
        toBlob(callback) {
          callback(null);
        },
      },
      "frag-run-atrium-w1-1f.png",
    ),
    "failed",
  );
});

test("the recap click listener ignores the untrusted download click", () => {
  const source = fs.readFileSync(new URL("../src/hud/hud.ts", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(source, /if \(!event\.isTrusted\) return;/);
});

test("Save card never restarts the recap", () => {
  assert.equal(recapClickAction({ armed: true, target: "save", restartable: true }), "keep");
  assert.equal(recapClickAction({ armed: false, target: "save", restartable: true }), "swallow");
  const dead = { code: "Enter", repeat: false, pauseResume: false, hp: 0, phase: "playing", armed: true };
  assert.equal(recapEnterAction({ ...dead, target: "save" }), "keep");

  const child = {};
  const copy = { contains: () => false };
  const line = { contains: () => false };
  const save = { contains: (node) => node === child };
  assert.equal(recapTarget(child, copy, line, save), "save");
  assert.equal(recapTarget({}, copy, line, save), "card");
  const canvas = {};
  assert.equal(recapTargetAt(canvas, 12, 12, () => child, copy, line, save), "save");
});
