import unittest
import yaml

from pipeline import build


class PortfolioTest(unittest.TestCase):
    def setUp(self):
        self.tax = build.load_taxonomy()
        self.onto = build.load_ontology()
        self.nodes, self.edges = build.load_graph()
        self.layer = yaml.safe_load(build.LAYER.read_text())
        self.model = yaml.safe_load(build.MODEL.read_text())

    def findings(self):
        return build.validate(self.tax, self.onto, self.nodes, self.edges, self.model, self.layer)

    def test_confidence_cannot_override_a_conflict(self):
        edge = next(e for e in self.edges if e["prov"]["by"] == "rule:ta-misconfig")
        edge["prov"]["conf"] = 1
        edge["o"] = "ex:ta-neu"
        self.assertEqual([f["subject"] for f in self.findings()], ["ex:ind-ra"])
        edge["o"] = "ex:ta-imm"
        edge["prov"]["conf"] = 0.2
        self.assertEqual(self.findings(), [])

    def test_class_requires_a_graph_path(self):
        edges = [e for e in self.edges if e["s"] != "ex:ta-heme"]
        inferred = build.reason(self.onto, self.nodes, edges)["inferred"]
        self.assertFalse(any(i["s"] == "ex:ind-aml" and i["p"] == "rdf:type" for i in inferred))

    def test_latest_snapshot_and_ratio(self):
        sql = build.compile_sql(self.layer, self.model, self.tax, ["therapeutic_area"],
                                ["enrolled_patients", "planned_patients", "enrolment_ratio"])
        rows = build.portfolio(self.tax, self.nodes, self.edges, sql)["results"]
        onc = next(r for r in rows if r["therapeutic_area"] == "TA.ONC")
        self.assertEqual(onc["enrolled_patients"], 250)
        self.assertEqual(onc["planned_patients"], 450)
        self.assertAlmostEqual(onc["enrolment_ratio"], 250 / 450)

    def test_duplicate_trial_join_fails(self):
        duplicate = next(e for e in self.edges if e["p"] == "ex:studiesAsset")
        with self.assertRaises(ValueError):
            build.portfolio(self.tax, self.nodes, self.edges + [duplicate], "")
