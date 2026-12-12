"""Validate the five layers, reason over them, and emit what the page reads.

Build the data used by the interactive examples.

    python pipeline/build.py
"""

from __future__ import annotations

import csv
import sqlite3
import json
import re
from collections import defaultdict, deque
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "spaces" / "grounding-stack" / "data.json"

TAXONOMY = ROOT / "taxonomy" / "therapeutic-area.yml"
ONTOLOGY = ROOT / "ontology" / "discovery.ttl"
NODES = ROOT / "graph" / "nodes.jsonl"
TRIPLES = ROOT / "graph" / "triples.jsonl"
MODEL = ROOT / "semantic" / "model.yml"
LAYER = ROOT / "semantic" / "layer.yml"

PREFIXES = {
    "owl": "http://www.w3.org/2002/07/owl#",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",
    "xsd": "http://www.w3.org/2001/XMLSchema#",
    "ex": "https://example.org/discovery#",
}


# ---------------------------------------------------------------- taxonomy
def load_taxonomy() -> dict:
    tax = yaml.safe_load(TAXONOMY.read_text())
    nodes = {n["code"]: n for n in tax["nodes"]}
    if len(nodes) != len(tax["nodes"]):
        raise ValueError("Duplicate taxonomy code")
    children = defaultdict(list)
    for code, node in nodes.items():
        if node["parent"]:
            children[node["parent"]].append(code)

    synonyms = {}
    for code, node in nodes.items():
        for syn in node.get("synonyms", []) + [node["label"]]:
            key = syn.strip().lower()
            if key in synonyms and synonyms[key] != code:
                raise SystemExit(f"synonym collision: {syn!r} -> {synonyms[key]} and {code}")
            synonyms[key] = code

    def depth(code: str) -> int:
        d, cur = 0, nodes[code]
        while cur["parent"]:
            if d >= len(nodes):
                raise ValueError(f"Taxonomy cycle from {code}")
            cur = nodes[cur["parent"]]
            d += 1
        return d

    return {"raw": tax, "nodes": nodes, "children": children,
            "synonyms": synonyms, "depth": {c: depth(c) for c in nodes}}


# ---------------------------------------------------------------- ontology
def statements(text: str) -> list[str]:
    """Split Turtle into statements, ignoring blank and comment lines."""
    buf, out = [], []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or stripped.startswith("@"):
            continue
        buf.append(stripped)
        if stripped.endswith("."):
            out.append(" ".join(buf))
            buf = []
    return out


def load_ontology() -> dict:
    classes: dict[str, dict] = {}
    props: dict[str, dict] = {}
    for st in statements(ONTOLOGY.read_text()):
        m = re.match(r"^(ex:[A-Za-z0-9_-]+)\s+a\s+([A-Za-z]+:[A-Za-z]+(?:\s*,\s*[A-Za-z]+:[A-Za-z]+)*)", st)
        if not m:
            continue
        subject, kinds = m.group(1), m.group(2)
        parts = {k.strip() for k in kinds.split(",")}
        if "owl:Class" in parts:
            classes.setdefault(subject, {"super": None})
            sub = re.search(r"rdfs:subClassOf\s+(ex:[A-Za-z0-9_-]+)", st)
            if sub:
                classes[subject]["super"] = sub.group(1)
        elif parts & {"owl:ObjectProperty", "owl:AnnotationProperty"}:
            kind = "annotation" if "owl:AnnotationProperty" in parts else "object"
            entry = props.setdefault(subject, {"kind": kind, "transitive": False, "inverse": None})
            if "owl:TransitiveProperty" in parts:
                entry["transitive"] = True
            inv = re.search(r"owl:inverseOf\s+(ex:[A-Za-z0-9_-]+)", st)
            if inv:
                entry["inverse"] = inv.group(1)
    return {"classes": classes, "props": props}


# ------------------------------------------------------------------- graph
def load_graph() -> tuple[list[dict], list[dict]]:
    nodes = [json.loads(l) for l in NODES.read_text().splitlines() if l.strip()]
    triples = [json.loads(l) for l in TRIPLES.read_text().splitlines() if l.strip()]
    return nodes, triples


# ----------------------------------------------------------------- reasoner
def reason(onto: dict, nodes: list[dict], triples: list[dict]) -> dict:
    """Forward-chaining over three rules that matter for production questions."""
    by_id = {n["id"]: n for n in nodes}
    edges = defaultdict(list)
    for t in triples:
        edges[t["p"]].append((t["s"], t["o"]))

    inferred = []

    # R1 transitive: partOf
    part_of = defaultdict(set)
    for s, o in edges["ex:partOf"]:
        part_of[s].add(o)
    changed = True
    while changed:
        changed = False
        for s in list(part_of):
            for mid in list(part_of[s]):
                for nxt in part_of.get(mid, ()):
                    if nxt not in part_of[s]:
                        part_of[s].add(nxt)
                        inferred.append({"s": s, "p": "ex:partOf", "o": nxt, "rule": "transitive"})
                        changed = True

    # R2 inverse: targets / targetedBy
    for s, o in edges["ex:targets"]:
        pair = (o, s)
        if pair not in edges["ex:targetedBy"]:
            inferred.append({"s": o, "p": "ex:targetedBy", "o": s, "rule": "inverse"})

    # R3 class membership: an Indication whose transitive partOf closure reaches the
    # oncology area is an OncologyIndication (the equivalence in ontology/discovery.ttl).
    for s, targets in part_of.items():
        kinds = by_id.get(s, {}).get("type", [])
        if "ex:Indication" in kinds and "ex:OncologyIndication" not in kinds:
            if "ex:ta-oncology" in targets:
                inferred.append({"s": s, "p": "rdf:type", "o": "ex:OncologyIndication",
                                 "rule": "class restriction"})

    # closure for query answering: every ancestor of every indication
    ancestors = {}
    for code in by_id:
        reach = set()
        stack = list(part_of.get(code, ()))
        while stack:
            cur = stack.pop()
            if cur in reach:
                continue
            reach.add(cur)
            stack.extend(part_of.get(cur, ()))
        if reach:
            ancestors[code] = sorted(reach)
    return {"inferred": inferred, "ancestors": ancestors,
            "closure_size": sum(len(v) for v in ancestors.values())}


# ---------------------------------------------------------------- validation
def validate(tax: dict, onto: dict, nodes: list[dict], triples: list[dict],
             model: dict, layer: dict) -> list[dict]:
    findings = []
    ids = {n["id"] for n in nodes}
    types = {n["id"]: set(n["type"]) for n in nodes}
    declared = set(onto["props"])

    for t in triples:
        for side in ("s", "o"):
            if not t[side].startswith("ex:") and not t[side].startswith("taxonomy:"):
                findings.append({"level": "error", "layer": "graph",
                                 "msg": f"{t[side]} is not in a known namespace"})
            elif t[side] not in ids:
                findings.append({"level": "error", "layer": "graph",
                                 "msg": f"{t['s']} -> {t['p']} -> {t['o']}: {t[side]} has no node declaration"})
        if t["p"] not in declared:
            findings.append({"level": "error", "layer": "graph",
                             "msg": f"predicate {t['p']} is not declared in the ontology"})

    # ontology class discipline: every instance type must exist as a class
    for node in nodes:
        for ty in node["type"]:
            if ty not in onto["classes"]:
                findings.append({"level": "error", "layer": "graph",
                                 "msg": f"{node['id']} asserts undeclared type {ty}"})
        code = node.get("taCode")
        if code and code not in tax["nodes"]:
            findings.append({"level": "error", "layer": "taxonomy",
                             "msg": f"{node['id']} carries taCode {code}, absent from the taxonomy"})

    # Single reporting area per indication in this scheme. Confidence is evidence, not policy.
    codes = {n["id"]: n.get("taCode") for n in nodes}
    for t in triples:
        if t["p"] != "ex:inTherapeuticArea":
            continue
        code, target = codes.get(t["s"]), codes.get(t["o"])
        if code not in tax["nodes"] or target not in tax["nodes"]:
            findings.append(dict(level="error", layer="graph", msg=f"Missing area mapping for {t['s']} or {t['o']}"))
        elif area(tax, code) != target:
            findings.append(dict(level="warn", layer="graph", subject=t["s"], object=t["o"],
                msg=f"{t['s']} mapped to {target} by {t['prov']['by']} at confidence {t['prov']['conf']}",
                detail=f"{code} rolls up to {area(tax, code)}. Hold this mapping for review."))

    # semantic layer references
    entity_attrs = {(e, a) for e, spec in model["entities"].items() for a in spec["attributes"]}
    for rel in model["relationships"]:
        frm = tuple(rel["from"].split("."))
        if frm not in entity_attrs:
            findings.append({"level": "error", "layer": "model", "msg": f"relationship source {rel['from']} not an attribute"})
        if not str(rel["to"]).startswith("taxonomy:"):
            to = tuple(str(rel["to"]).split("."))
            if to not in entity_attrs:
                findings.append({"level": "error", "layer": "model", "msg": f"relationship target {rel['to']} not an attribute"})

    dims = {d["name"] for d in layer["dimensions"]}
    metrics = {m["name"] for m in layer["metrics"]}
    if len(dims) != len(layer["dimensions"]):
        findings.append({"level": "error", "layer": "layer", "msg": "duplicate dimension name"})
    if len(metrics) != len(layer["metrics"]):
        findings.append({"level": "error", "layer": "layer", "msg": "duplicate metric name"})
    for m in layer["metrics"]:
        if m["type"] == "ratio" and m.get("additive", True):
            findings.append({"level": "error", "layer": "layer", "msg": f"{m['name']} is a ratio marked additive"})
    for d in layer["dimensions"]:
        ent = d["source"].split(".")[0]
        if ent not in model["entities"]:
            findings.append({"level": "error", "layer": "layer", "msg": f"dimension {d['name']} sources unknown entity {ent}"})
    return findings


# ------------------------------------------------------------------- SQL gen
def compile_sql(layer: dict, model: dict, tax: dict, dimensions: list[str], metrics: list[str]) -> str:
    """Emit SQL from the layer definition, with the taxonomy rollup materialised
    from taxonomy/therapeutic-area.yml rather than hard-coded."""
    dims = {d["name"]: d for d in layer["dimensions"]}
    mets = {m["name"]: m for m in layer["metrics"]}

    rollup = ",\n".join(f"    ('{c}', '{area(tax, c)}')" for c in tax["nodes"])
    expr = {
        "therapeutic_area": "rollup.area_code",
        "phase": "trial.phase",
        "modality": "asset.modality",
        "trial_status": "trial.status",
    }

    select, group = [], []
    for d in dimensions:
        e = expr.get(d, dims[d]["source"])
        select.append(f"  {e} AS {d}")
        group.append(e)
    for m in metrics:
        select.append(f"  {mets[m]['sql']} AS {m}")

    tables = {k: v["table"] for k, v in model["entities"].items()}
    latest = ("  (SELECT trial_id, enrolled, planned, screen_fails FROM (\n"
              "     SELECT *, ROW_NUMBER() OVER (PARTITION BY trial_id ORDER BY snapshot_date DESC) AS rn\n"
              f"     FROM {tables['enrolment']}) t WHERE rn = 1) enrolment")

    sql = [
        "-- generated by pipeline/build.py from semantic/model.yml + semantic/layer.yml + the taxonomy",
        f"-- metrics: {', '.join(metrics)}",
        f"-- dimensions: {', '.join(dimensions)}",
        "WITH taxonomy_rollup (ta_code, area_code) AS (",
        "  VALUES",
        rollup,
        ")",
        "SELECT",
        ",\n".join(select),
        "FROM",
        latest,
        f"  JOIN {tables['trial']} trial           ON trial.trial_id = enrolment.trial_id",
        f"  JOIN {tables['asset']} asset           ON asset.asset_id = trial.asset_id",
        f"  JOIN {tables['indication']} indication ON indication.indication_id = trial.indication_id",
        "  JOIN taxonomy_rollup rollup    ON rollup.ta_code = indication.ta_code",
    ]
    if group:
        sql.append("GROUP BY " + ", ".join(str(i + 1) for i in range(len(group))))
    sql.append("ORDER BY " + ", ".join(str(i + 1) for i in range(len(group) or 1)))
    return "\n".join(sql)


def area(tax, code):
    while tax["nodes"][code]["parent"]:
        code = tax["nodes"][code]["parent"]
    return code


def portfolio(tax, nodes, triples, sql):
    """Project graph paths to trial grain, then execute the published query."""
    by_id = {n["id"]: n for n in nodes}
    links = defaultdict(list)
    for t in triples:
        links[t["s"], t["p"]].append(t)

    def one(subject, predicate):
        edge, = links[subject, predicate]
        return edge["o"]

    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE dim_trial(trial_id TEXT PRIMARY KEY, asset_id TEXT, indication_id TEXT, phase TEXT);
        CREATE TABLE dim_asset(asset_id TEXT PRIMARY KEY);
        CREATE TABLE dim_indication(indication_id TEXT PRIMARY KEY, ta_code TEXT NOT NULL);
        CREATE TABLE fct_enrolment(trial_id TEXT, snapshot_date TEXT, enrolled INTEGER,
          planned INTEGER, screen_fails INTEGER, PRIMARY KEY(trial_id, snapshot_date));
    """)
    paths = []
    for trial in nodes:
        if "ex:Trial" not in trial["type"]:
            continue
        tid = trial["id"]
        asset = one(tid, "ex:studiesAsset")
        ind = one(tid, "ex:studiesIndication")
        code = by_id[ind]["taCode"]
        db.execute("INSERT INTO dim_trial VALUES (?,?,?,?)", (tid, asset, ind, trial["phase"]))
        db.execute("INSERT OR IGNORE INTO dim_asset VALUES (?)", (asset,))
        db.execute("INSERT OR IGNORE INTO dim_indication VALUES (?,?)", (ind, code))
        paths.append(dict(trial=tid, asset=asset, indication=ind, area=area(tax, code),
                          targets=[e["o"] for e in links[asset, "ex:targets"]]))
    with (ROOT / "semantic/snapshots.csv").open() as f:
        snapshots = list(csv.DictReader(f))
    if {s["trial_id"] for s in snapshots} != {p["trial"] for p in paths}:
        raise ValueError("Snapshot and portfolio trial IDs must match")
    db.executemany("INSERT INTO fct_enrolment VALUES (:trial_id,:snapshot_date,:enrolled,:planned,:screen_fails)", snapshots)
    rows = [dict(row) for row in db.execute(sql)]
    db.close()
    return dict(paths=paths, results=rows, snapshots=snapshots)



def main() -> None:
    tax = load_taxonomy()
    onto = load_ontology()
    nodes, triples = load_graph()
    model = yaml.safe_load(MODEL.read_text())
    layer = yaml.safe_load(LAYER.read_text())

    findings = validate(tax, onto, nodes, triples, model, layer)
    facts = reason(onto, nodes, triples)

    errors = [f for f in findings if f["level"] == "error"]
    if errors:
        for f in errors:
            print("ERROR", f["layer"], f["msg"])
        raise SystemExit(f"{len(errors)} blocking findings")

    by_id = {n["id"]: n for n in nodes}
    strings = len(tax["synonyms"])
    alternates = strings - len(tax["nodes"])
    max_depth = max(tax["depth"].values())

    out = {
        "taxonomy": {
            "scheme": tax["raw"]["scheme"],
            "version": tax["raw"]["version"],
            "nodes": len(tax["nodes"]),
            "strings": strings,
            "alternates": alternates,
            "levels": len(tax["raw"]["levels"]),
            "max_depth": max_depth,
            "tree": [{"code": c, "label": n["label"], "level": n["level"],
                      "parent": n["parent"], "depth": tax["depth"][c],
                      "synonyms": n.get("synonyms", []),
                      "children": len(tax["children"].get(c, []))}
                     for c, n in tax["nodes"].items()],
            "synonym_map": tax["synonyms"],
            "alternates_by_term": {c: len(n.get("synonyms", [])) for c, n in tax["nodes"].items()},
        },
        "ontology": {
            "classes": len(onto["classes"]),
            "object_properties": sum(1 for p in onto["props"].values() if p["kind"] == "object"),
            "annotation_properties": sum(1 for p in onto["props"].values() if p["kind"] == "annotation"),
            "transitive": [k for k, v in onto["props"].items() if v["transitive"]],
            "inverse": [[k, v["inverse"]] for k, v in onto["props"].items() if v["inverse"]],
            "classes_detail": [{"id": k, "super": v["super"]} for k, v in onto["classes"].items()],
        },
        "graph": {
            "nodes": len(nodes),
            "class_types": len({ty for n in nodes for ty in n["type"]}),
            "asserted": len(triples),
            "inferred": len(facts["inferred"]),
            "closure": facts["closure_size"],
            "inferred_detail": facts["inferred"],
            "entities": [{"id": n["id"], "label": n["label"], "type": n["type"],
                          "taCode": n.get("taCode"), "phase": n.get("phase")} for n in nodes],
            "assertions": [{"s": t["s"], "p": t["p"], "o": t["o"], **t["prov"]} for t in triples],
        },
        "model": {
            "name": model["name"],
            "entities": [{"name": k, "table": v["table"], "pk": v["primary_key"],
                          "attributes": len(v["attributes"]), "description": v["description"]}
                         for k, v in model["entities"].items()],
            "relationships": model["relationships"],
        },
        "layer": {
            "name": layer["name"],
            "dimensions": layer["dimensions"],
            "metrics": layer["metrics"],
            "refusals": layer["refusals"],
            "sql": compile_sql(layer, model, tax, ["therapeutic_area", "phase"],
                               ["enrolled_patients", "planned_patients", "enrolment_ratio"]),
        },
        "checks": findings,
        "ancestors": facts["ancestors"],
    }
    out["portfolio"] = portfolio(tax, nodes, triples, out["layer"]["sql"])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    print(f"taxonomy {len(tax['nodes'])} nodes / {alternates} alternates / {strings} strings")
    print(f"ontology {len(onto['classes'])} classes / {len(onto['props'])} properties")
    print(f"graph    {len(nodes)} nodes / {len(triples)} asserted / {len(facts['inferred'])} inferred")
    print(f"checks   {len(findings)} ({len(errors)} errors)")
    print(f"-> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
