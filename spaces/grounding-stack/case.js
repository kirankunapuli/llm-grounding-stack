export function renderCase(data) {
  const el = id => document.getElementById(id);
  const nodes = new Map(data.graph.entities.map(n => [n.id, n]));
  const label = id => nodes.get(id).label;
  const area = nodes.get("ex:ta-oncology");
  const paths = data.portfolio.paths.flatMap(path => {
    const {trial, indication, asset} = path;
    const mapping = data.graph.assertions.find(e => e.s === indication &&
      e.p === "ex:inTherapeuticArea" && e.o === area.id);
    if (!mapping) return [];
    const evidence = data.graph.assertions.filter(e => e === mapping ||
      (e.s === trial && ["ex:studiesAsset", "ex:studiesIndication"].includes(e.p)) ||
      (e.s === asset && e.p === "ex:targets"));
    return [{...path, mapping, evidence, code: nodes.get(indication).taCode,
      conflict: path.area !== area.taCode}];
  });
  function add(parent, tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  const countTargets = rows => new Set(rows.flatMap(p => p.targets)).size;
  el("trials-count").textContent = data.portfolio.paths.length;
  el("raw-count").textContent = countTargets(paths);
  el("conflict-count").textContent = new Set(paths.filter(p => p.conflict).map(p => p.indication)).size;
  el("checked-count").textContent = countTargets(paths.filter(p => !p.conflict));
  function compare(checked) {
    el("raw").setAttribute("aria-pressed", !checked);
    el("checked").setAttribute("aria-pressed", checked);
    const included = paths.filter(p => !checked || !p.conflict);
    const targets = [...new Set(included.flatMap(p => p.targets))];
    const assets = new Set(included.map(p => p.asset));
    el("answer").textContent = targets.length + " targets across " + assets.size + " assets";
    el("paths").replaceChildren();
    const aside = el("decision");
    aside.replaceChildren();
    add(aside, "small", checked ? "Mapping held for review" : "Unchecked inclusion");
    for (const p of paths) {
      const row = add(el("paths"), "details");
      const head = add(row, "summary");
      add(head, "strong", p.targets.map(label).join(" + "));
      add(head, "span", label(p.asset) + " · " + label(p.indication));
      add(head, "b", p.conflict && checked ? "Held" : "Included");
      for (const e of p.evidence) {
        add(row, "p", [label(e.s), e.p.slice(3), label(e.o)].join(" → "));
        add(row, "code", e.by + " · confidence " + e.conf);
      }
      add(row, "p", "Reporting path · " + p.code + " → " + p.area);
      if (p.conflict) {
        row.className = "disputed";
        const root = data.taxonomy.tree.find(t => t.code === p.area);
        add(aside, "h3", label(p.asset) + " · " + label(p.indication));
        add(aside, "p", p.mapping.by + " assigns Oncology at confidence " + p.mapping.conf +
          ". Taxonomy v" + data.taxonomy.version + " places " + p.code + " under " + root.label + ".");
      }
    }
    add(aside, "p", checked ?
      "The conflict triggers review at any confidence. The indication steward should verify the source rule, record a decision and rerun the shortlist." :
      "The agent follows every Oncology assertion. Switch on the taxonomy check to see which targets lose their only supporting path.");
    const record = {mode: checked ? "taxonomy check" : "raw", taxonomyVersion: data.taxonomy.version,
      synthetic: true, targets, paths: paths.map(p => ({...p, included: !checked || !p.conflict}))};
    el("record").href = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(record, null, 2));
  }
  el("raw").onclick = () => compare(false);
  el("checked").onclick = () => compare(true);
  compare(true);
}
