# The grounding stack

**Taxonomy, ontology, knowledge graph, semantic model, semantic layer — what each one actually is, what it can answer, and what it gives an LLM agent.**

An independent reference with a runnable pharmaceutical example, built by [Kiran Kunapuli](https://github.com/kirankunapuli).

Live page: **https://huggingface.co/spaces/kirankunapuli/grounding-stack**

---

## Why this exists

"We're building a semantic layer" is used to describe at least five different artifacts. They
are not ordered by sophistication and they fail in different ways. This repo defines each one
against a single running example — drug-discovery portfolio data — ships the artifacts so the
definitions are checkable, and connects them to the question that matters in 2026: which of
these does a model need in order to act correctly rather than plausibly?

## The five, in one table

| Layer | Question it answers | Unit of content | Formalism | What breaks without it |
|---|---|---|---|---|
| **Taxonomy** | What is this called, and what is its parent? | a term, with synonyms and one parent | tree / SKOS concept scheme | Two teams mean different things by *NSCLC*; counts don't add up |
| **Ontology** | What kind of thing is this, and what follows logically? | a class, a property, a restriction | OWL / description logic | You can say *part of* but not *transitively*, so roll-ups become hand-written SQL |
| **Knowledge graph** | Which specific things are related, and who says so? | subject–predicate–object with provenance | RDF / property graph | Answers live in six systems; the join is a human |
| **Semantic model** | What is an entity, what identifies it, how does it join? | entity, key, relationship | dimensional model / ER | Every analyst re-derives the same joins, slightly differently |
| **Semantic layer** | What does this metric mean, exactly, for every consumer? | metric, dimension, filter, refusal | metric spec compiling to SQL | Two dashboards disagree; an agent invents its own average |

## What is in the repo

```
taxonomy/therapeutic-area.yml    20 terms, 3 levels, 43 alternate labels
ontology/discovery.ttl           14 OWL classes, 10 object + 3 annotation properties,
                                 transitive partOf, inverse targets/targetedBy,
                                 one class defined by restriction
graph/nodes.jsonl                36 instances across 11 asserted class types
graph/triples.jsonl              38 asserted edges, each with `by` and `conf`
semantic/model.yml               4 entities, keys, 4 relationships
semantic/layer.yml               4 dimensions, 4 metrics, 2 declared refusals
pipeline/build.py                validation + forward-chaining + SQL generation
spaces/grounding-stack/          the static page (reads only data.json)
```

## Run it

```bash
python -m pip install -r requirements.txt
python pipeline/build.py          # validates, reasons, emits spaces/grounding-stack/data.json
open spaces/grounding-stack/index.html   # or: python -m http.server -d spaces/grounding-stack
```

`build.py` exits non-zero on any blocking finding. It checks that every graph predicate is
declared in the ontology, every asserted class exists, every `taCode` resolves in the
taxonomy, every relationship endpoint is a declared attribute, and no metric is a ratio marked
additive.

## What the build actually derives

Numbers come from the last run, not from prose:

| | count |
|---|---|
| taxonomy terms / alternate labels / registered strings | 20 / 43 / 63 |
| OWL classes / object properties | 14 / 10 |
| graph nodes / asserted edges | 36 / 38 |
| edges derived by the reasoner | 13 |
| ancestor links in the `partOf` closure | 17 |
| validation findings | 1 (warn) |

The 13 derived edges come from three declared commitments:

- `ex:partOf a owl:TransitiveProperty` → 6 `partOf` edges that no one asserted
- `ex:targets owl:inverseOf ex:targetedBy` → 6 reverse edges, so "which assets target EGFR" is
  answerable from assertions written the other direction
- `ex:OncologyIndication owl:equivalentClass [ hasValue ex:ta-oncology ]` → 1 type membership
  derived from class position rather than maintained as a list

## The governance finding

The graph contains a deliberately wrong edge: rheumatoid arthritis asserted in oncology by
`rule:ta-misconfig` at confidence `0.4`, contradicting its own taxonomy code `TA.IMM.AUTO.RA`.
The graph accepts it — a graph accepts anything its predicates allow. What makes it reviewable
is the provenance *on the edge*. This is the argument for putting `by` and `conf` inside the
triple, and the same mechanism an agent needs when it writes an extracted fact.

## How to sequence it

1. One taxonomy per contested noun, with alternate labels — the file, not a wiki page.
2. The semantic model of the systems you already have, including the joins people do by hand.
3. Ten metrics with additivity flags and declared refusals.
4. An ontology only where logic is needed — the relations that are genuinely transitive or inverse.
5. A graph over the integration you already do manually, with provenance on every edge.
6. Publish three agent-facing tools: resolve a term, query a declared metric, read edges.

The page has the full table with owners, artifacts and what each step unblocks.

## The agent argument

Each layer removes one specific failure, and the failure is never an error message — it is a
confident wrong answer.

| Agent failure | Prevented by |
|---|---|
| Resolves "NSCLC" to a different thing each run | Taxonomy |
| Guesses which column is the therapeutic area | Ontology + taxonomy roll-up |
| Averages a ratio column | Semantic layer (`type: ratio`, `additive: false`) |
| Joins trial to site on the wrong key | Semantic model |
| Asserts a relationship from one abstract | Knowledge graph provenance |
| Answers a different question, fluently | Declared refusals |

The stack does not make the model smarter. It makes the deterministic part checkable, which
leaves the model the smaller job of turning a question into three declared calls.

## Limits

- Small on purpose: 20 terms, 36 nodes, 4 metrics. Enough to show every mechanism, far too
  small to say anything about scale or cost.
- No triple store and no OWL reasoner. Inference is a forward-chaining loop over three declared
  rules in `pipeline/build.py`. Production would use OWL-RL or a datalog engine, and answers
  may differ at the edges where OWL is undecidable.
- Fictitious content. Assets, trials, sites and people are invented. Public standards (OWL 2,
  SKOS, RDF 1.1, PROV-O) are referenced, never reproduced; no licensed terminology such as
  SNOMED CT or MedDRA is included.
- Mapping between real vocabularies (MeSH, ChEBI, GO, MONDO, MedDRA, internal registries) is
  the actual hard part of pharma semantics and is out of scope here.
- No agent was evaluated. The tool contract is defined and traced; no accuracy is claimed.

## Reference standards

- [OWL 2 Structural Specification](https://www.w3.org/TR/owl2-overview/) — classes, property
  characteristics, restrictions
- [SKOS Reference](https://www.w3.org/TR/skos-reference/) — concept schemes, preferred and
  alternate labels
- [RDF 1.1 Concepts](https://www.w3.org/TR/rdf11-concepts/) — triples and named graphs
- [PROV-O](https://www.w3.org/TR/prov-o/) — the provenance model the edge fields imitate

## License

MIT for the code and the synthetic data. The prose is CC BY 4.0.
