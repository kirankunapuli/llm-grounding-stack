import { renderCase } from "./case.js";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const D = await fetch("data.json").then((r) => {
  if (!r.ok) throw new Error("data.json " + r.status);
  return r.json();
});

/* ---------------------------------------------------------------- theme */
const root = document.documentElement;
renderCase(D);
function showTheme() {
  const dark = getComputedStyle(root).colorScheme === "dark";
  $("#theme-icon").textContent = dark ? "☀" : "☾";
  $("#theme-label").textContent = dark ? "Light" : "Dark";
  $("#theme").hidden = false;
}
showTheme();
$("#theme").addEventListener("click", () => {
  root.dataset.theme = getComputedStyle(root).colorScheme === "dark" ? "light" : "dark";
  try { localStorage.setItem("grounding-stack-theme", root.dataset.theme); } catch {}
  showTheme();
});

/* ---------------------------------------------------------------- stats */
const short = (id) => id.replace("ex:", "");
const taNodes = D.taxonomy.tree;
const taByCode = Object.fromEntries(taNodes.map((n) => [n.code, n]));
const topOf = (code) => {
  let cur = taByCode[code];
  while (cur && cur.parent) cur = taByCode[cur.parent];
  return cur ? cur.code : code;
};

const setText = (sel, v) => { const n = $(sel); if (n) n.textContent = v; };
setText("#s-tax", D.taxonomy.nodes);
setText("#s-alt", D.taxonomy.alternates);
setText("#s-alt2", D.taxonomy.alternates);
setText("#s-tax2", D.taxonomy.nodes);
setText("#s-onto", D.ontology.classes);
setText("#s-obj", D.ontology.object_properties);
setText("#s-ann", D.ontology.annotation_properties);
setText("#s-graph", D.graph.asserted);
setText("#s-inferred", D.graph.inferred);

/* ------------------------------------------------------------ taxonomy */
const TREE = $("#tree");
function nodeEl(n) {
  const kids = taNodes.filter((c) => c.parent === n.code).sort((a, b) => a.label.localeCompare(b.label));
  const meta = kids.length ? `${kids.length} narrower` : `${n.synonyms.length} synonyms`;
  const alts = n.synonyms.length
    ? ": " + n.synonyms.map((s) => `<code>${esc(s)}</code>`).join(" ")
    : "";
  const el = document.createElement("div");
  el.className = "tree-node";
  el.innerHTML = `<details ${n.depth === 0 ? "open" : ""}>
      <summary><span class="tree-code">${esc(n.code)}</span>
        <span class="tree-label">${esc(n.label)}</span>
        <span class="tree-meta">${meta}</span>
      </summary>
      <div class="tree-kids">
        <p class="tree-def">level ${n.depth} &middot; ${n.synonyms.length} alternate labels${alts}</p>
      </div></details>`;
  const holder = el.querySelector(".tree-kids");
  kids.forEach((c) => holder.appendChild(nodeEl(c)));
  return el;
}
taNodes.filter((n) => !n.parent).sort((a, b) => a.label.localeCompare(b.label))
  .forEach((n) => TREE.appendChild(nodeEl(n)));

$("#syn-count").textContent = Object.keys(D.taxonomy.synonym_map).length;
const synInput = $("#syn-input");
const resolve = (q) => {
  const key = String(q).trim().toLowerCase();
  if (!key) return null;
  if (D.taxonomy.synonym_map[key]) return { code: D.taxonomy.synonym_map[key], exact: true };
  const hits = Object.keys(D.taxonomy.synonym_map).filter((s) => s.includes(key) || key.includes(s));
  return hits.length ? { code: D.taxonomy.synonym_map[hits[0]], exact: false, matched: hits[0] } : null;
};
const ancestorsOf = (code) => {
  const out = [];
  let cur = taByCode[code];
  while (cur && cur.parent) { out.push(cur.parent); cur = taByCode[cur.parent]; }
  return out;
};
function renderSyn() {
  const r = resolve(synInput.value);
  const v = $("#syn-verdict");
  if (!r) { v.innerHTML = `no match for <code>${esc(synInput.value)}</code> — an unresolved term is the correct outcome; guessing is how two teams end up with two numbers.`; return; }
  const n = taByCode[r.code];
  const anc = ancestorsOf(r.code);
  v.innerHTML = `<b>${esc(n.code)}</b> ${esc(n.label)} &nbsp;<span class="pill">${r.exact ? "exact" : "partial: " + esc(r.matched)}</span>
    ${anc.length ? `<br><span class="dim">ancestors:</span> ${anc.map((a) => `<code>${esc(a)}</code> ${esc(taByCode[a].label)}`).join(" &rarr; ")}` : "<br><span class=\"dim\">top-level term, no ancestors</span>"}`;
}
synInput.addEventListener("input", renderSyn);
renderSyn();

/* ------------------------------------------------------------ ontology */
$("#onto-facts").innerHTML = [
  ["ex:partOf a owl:TransitiveProperty", "if A part of B and B part of C, then A part of C &mdash; the roll-up is a consequence, not a code change",
   D.graph.inferred_detail.filter((i) => i.rule === "transitive").length + " <code>partOf</code> edges"],
  ["ex:targets owl:inverseOf ex:targetedBy", "&ldquo;which assets target EGFR&rdquo; is answerable from assertions written the other way round",
   D.graph.inferred_detail.filter((i) => i.rule === "inverse").length + " <code>targetedBy</code> edges"],
  ["ex:OncologyIndication owl:equivalentClass [ partOf hasValue ex:ta-oncology ]", "membership follows from position in the closure, not from a list somebody maintains",
   D.graph.inferred_detail.filter((i) => i.rule === "class restriction").length + " type assertion"],
  ["ex:prov:confidence a owl:AnnotationProperty", "a statement can carry its own doubt, so review can be targeted instead of total",
   "1 finding, shown below"],
].map(([dec, why, n]) => `<tr><td><code>${dec}</code></td><td>${why}</td><td>${n}</td></tr>`).join("");

$("#onto-classes").innerHTML = D.ontology.classes_detail
  .sort((a, b) => short(a.id).localeCompare(short(b.id)))
  .map((c) => `<tr><td><code>${esc(short(c.id))}</code></td><td>${c.super ? `<code>${esc(short(c.super))}</code>` : '<span class="dim">owl:Thing</span>'}</td></tr>`).join("");

$("#inf-asserted").textContent = D.graph.asserted;
$("#inf-count").textContent = D.graph.inferred;
$("#inf-closure").textContent = D.graph.closure + " ancestor links";
$("#inf-body").innerHTML = D.graph.inferred_detail.map((i) => `<tr>
  <td><code>${esc(short(i.s))}</code></td><td><code>${esc(short(i.p))}</code></td>
  <td><code>${esc(short(i.o))}</code></td><td><span class="pill">${esc(i.rule)}</span></td></tr>`).join("");

/* --------------------------------------------------------------- graph */
const gNodes = D.graph.entities;
setText("#g-nodes", gNodes.length);
setText("#g-types", D.graph.class_types);
setText("#g-asserted", D.graph.asserted);
setText("#g-preds", new Set(D.graph.assertions.map((a) => a.p)).size);
setText("#g-flags", D.checks.length);

const labelOf = (id) => (gNodes.find((n) => n.id === id) || {}).label || short(id);
$("#graph-body").innerHTML = D.graph.assertions
  .slice()
  .sort((a, b) => a.p.localeCompare(b.p) || a.s.localeCompare(b.s))
  .map((a) => `<tr>
    <td><code>${esc(short(a.p))}</code></td>
    <td>${esc(labelOf(a.s))}<br><span class="dim mono">${esc(short(a.s))}</span></td>
    <td>${esc(labelOf(a.o))}<br><span class="dim mono">${esc(short(a.o))}</span></td>
    <td><code>${esc(a.by)}</code></td>
    <td class="${a.conf < 0.7 ? "conf-low" : ""}">${a.conf.toFixed(2)}</td></tr>`).join("");

$("#graph-flag").innerHTML = D.checks.map((c) => `<div class="flag ${c.level}">
  <b>${c.level === "warn" ? "validation finding" : "error"}</b>
  <p>${esc(c.msg)}</p>${c.detail ? `<p class="dim">${esc(c.detail)}</p>` : ""}
</div>`).join("");

/* --------------------------------------------------------------- layer */
$("#model-cards").innerHTML = D.model.entities.map((e) => `<article class="card">
  <h4>${esc(e.name)}</h4>
  <p class="mono dim">${esc(e.table)} &middot; pk ${esc(String(e.pk))}</p>
  <p>${esc(e.description)}</p>
  <p class="dim">${e.attributes} attributes</p></article>`).join("");

$("#metric-body").innerHTML = D.layer.metrics.map((m) => `<tr>
  <td><code>${esc(m.name)}</code></td><td>${esc(m.type)}</td>
  <td>${m.additive ? "yes" : '<span class="pill warn">no</span>'}</td>
  <td><code>${esc(m.sql)}</code>${m.note ? `<br><span class="dim">${esc(m.note)}</span>` : ""}</td></tr>`).join("");

$("#sql").textContent = D.layer.sql;
$("#refusal-body").innerHTML = D.layer.refusals.map((r) => `<tr><td><code>${esc(r.when)}</code></td><td>${esc(r.reason)}</td></tr>`).join("");

/* ----------------------------------------------------------- ask panel */
const oncology = D.portfolio.results.filter(r => r.therapeutic_area === "TA.ONC");
const oncAnswer = oncology.map(r => r.phase + " · " + r.enrolled_patients).join(" / ");
const sum = key => oncology.reduce((acc, row) => acc + row[key], 0);
const enrolled = sum("enrolled_patients");
const planned = sum("planned_patients");
const percent = value => (value * 100).toFixed(1) + "%";
$("#ratio-example").textContent = enrolled + " enrolled / " + planned + " planned = " +
  percent(enrolled / planned) + ". Averaging phase percentages gives " +
  percent(sum("enrolment_ratio") / oncology.length) +
  " because it gives the smallest phase the same weight as the largest.";
const QUESTIONS = [
  {
    id: "enrol",
    q: "How many patients are enrolled in oncology trials, by phase?",
    layers: ["taxonomy", "semantic model", "semantic layer"],
    steps: () => [
      ["taxonomy", `resolve "oncology" &rarr; <code>TA.ONC</code>, roll-up covers ${taNodes.filter((n) => topOf(n.code) === "TA.ONC" && n.code !== "TA.ONC").length} descendant terms`],
      ["semantic model", "Join each trial to its indication and latest enrolment snapshot. Two sites on one trial must never double its count."],
      ["semantic layer", "Sum enrolled patients by area and phase, then select TA.ONC from the SQLite results."],
    ],
    verdict: oncAnswer + ". Synthetic enrolments across trials. No cross-trial patient deduplication.",
  },
  {
    id: "egfr",
    q: "Which of our assets target EGFR?",
    layers: ["ontology", "graph"],
    steps: () => {
      const inv = D.graph.inferred_detail.filter((i) => i.rule === "inverse" && i.s === "ex:tgt-egfr");
      const own = D.graph.assertions.filter((a) => a.o === "ex:tgt-egfr");
      return [
        ["graph", `${own.length} asserted <code>targets</code> edge`],
        ["ontology", `<code>targetedBy</code> is declared <code>owl:inverseOf</code>, so ${inv.length} reverse edge is derived: <code>${inv.map((i) => short(i.s)).join(", ")}</code>`],
        ["answer", `${own.map((a) => labelOf(a.s)).join(", ")} — confidence ${own.map((a) => a.conf.toFixed(2)).join(", ")}`],
      ];
    },
    verdict: "A taxonomy cannot do this at all: it has no edges between assets and targets. The ontology does not store the answer either — it stores the rule that makes the reverse direction queryable.",
  },
  {
    id: "ratio",
    q: "What is the enrolment rate per therapeutic area?",
    layers: ["semantic layer"],
    steps: () => [
      ["semantic layer", `<code>enrolment_ratio</code> is declared <code>type: ratio</code>, <code>additive: false</code>`],
      ["compile", `the layer emits <code>SUM(enrolled) / NULLIF(SUM(planned), 0)</code>, never <code>AVG(ratio)</code>`],
      ["refusal", `grain <code>trial</code> with aggregation is refused: ${esc(D.layer.refusals[0].reason)}`],
    ],
    verdict: "The layer is the only artifact here that can refuse. A model given a column called rate will average it; that answer is wrong by a margin nobody notices, which is worse than an error.",
  },
  {
    id: "aml",
    q: "Is acute myeloid leukaemia an oncology indication?",
    layers: ["taxonomy", "ontology"],
    steps: () => {
      const inf = D.graph.inferred_detail.find((i) => i.s === "ex:ind-aml" && i.p === "rdf:type");
      return [
        ["taxonomy", `<code>TA.ONC.HEME.AML</code> is a descendant of <code>TA.ONC</code>, so the label says yes`],
        ["graph", `the node is asserted only as <code>Indication</code>`],
        ["ontology", inf ? `derived <code>OncologyIndication</code> via the class restriction` : "no inference available"],
      ];
    },
    verdict: "Both layers agree here, and they agree for different reasons: one by position in a tree, one by a logical restriction. When they disagree, the disagreement is a finding — which is the point of keeping both.",
  },
  {
    id: "ra",
    q: "Who says rheumatoid arthritis is in oncology?",
    layers: ["graph"],
    steps: () => {
      const bad = D.graph.assertions.find((a) => a.s === "ex:ind-ra" && a.p === "ex:inTherapeuticArea");
      return [
        ["graph", bad ? `<code>${esc(bad.by)}</code> at confidence ${bad.conf.toFixed(2)} &rarr; <code>${esc(short(bad.o))}</code>` : "no such edge"],
        ["taxonomy", `the term's own code is <code>TA.IMM.AUTO.RA</code>`],
        ["validation", "flagged: provenance contradicts the tree"],
      ];
    },
    verdict: "This is the question a graph answers and a taxonomy cannot: not just what is asserted, but by whom. Provenance is what converts a wrong statement into a reviewable one.",
  },
];

const selWrap = $("#ask-select-wrap");
const sel = document.createElement("select");
sel.className = "lab-input";
sel.id = "ask-select";
sel.innerHTML = QUESTIONS.map((q) => `<option value="${q.id}">${esc(q.q)}</option>`).join("");
selWrap.appendChild(sel);

function renderAsk() {
  const q = QUESTIONS.find((x) => x.id === sel.value);
  $("#ask-path").innerHTML = q.layers.map((l) => `<span class="pill">${esc(l)}</span>`).join(" ");
  $("#ask-steps").innerHTML = `<ol class="steps">${q.steps().map(([l, t]) => `<li><b>${esc(l)}</b> ${t}</li>`).join("")}</ol>`;
  $("#ask-verdict").innerHTML = q.verdict;
  renderTrace(q);
}
sel.addEventListener("change", renderAsk);
renderAsk();

/* --------------------------------------------------------- agent trace */
function renderTrace(q) {
  const call = {
    enrol: () => [
      `resolve_term("oncology")`,
      `  -> {code: "TA.ONC", descendants: ${taNodes.filter((n) => topOf(n.code) === "TA.ONC" && n.code !== "TA.ONC").length}}`,
      ``,
      `query_metric(metric="enrolled_patients", dimensions=["phase"],`,
      `             filters={therapeutic_area: "TA.ONC"})`,
      `  -> compiled against semantic/layer.yml`,
      "  -> " + oncAnswer,
    ],
    egfr: () => [
      `neighbours("ex:tgt-egfr", predicate="ex:targets", direction="in")`,
      `  -> uses declared inverse ex:targetedBy`,
      `  -> ${D.graph.inferred_detail.filter((i) => i.s === "ex:tgt-egfr").length} derived edge(s)`,
      `cite(edge)  # not restate(edge)`,
    ],
    ratio: () => [
      `query_metric(metric="enrolment_ratio", dimensions=["therapeutic_area"])`,
      `  -> type=ratio additive=false`,
      `  -> emits SUM(numerator)/NULLIF(SUM(denominator),0)`,
      ``,
      `query_metric(metric="enrolment_ratio", dimensions=["trial"], aggregate=true)`,
      `  -> REFUSED: ${D.layer.refusals[0].reason}`,
    ],
    aml: () => [
      `resolve_term("AML")`,
      `  -> {code: "TA.ONC.HEME.AML", ancestors: ["TA.ONC.HEME","TA.ONC"]}`,
      `infer_type("ex:ind-aml")`,
      `  -> "ex:OncologyIndication" via class restriction`,
    ],
    ra: () => {
      const bad = D.graph.assertions.find((a) => a.s === "ex:ind-ra" && a.p === "ex:inTherapeuticArea");
      return [
        `neighbours("ex:ind-ra", predicate="ex:inTherapeuticArea")`,
        bad ? `  -> {object: "ex:ta-oncology", by: "${bad.by}", conf: ${bad.conf}}` : `  -> none`,
        `validate(edge)`,
        `  -> WARN: taxonomy code TA.IMM.AUTO.RA contradicts ex:ta-oncology`,
        `  -> escalate to steward, do not answer`,
      ];
    },
  }[q.id];
  $("#agent-trace").textContent = call().join("\n");
}

/* ---------------------------------------------------------------- misc */
$("#totop").addEventListener("click", (e) => {
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
