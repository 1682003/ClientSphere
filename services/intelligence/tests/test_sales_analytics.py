import unittest
from datetime import datetime, timedelta, timezone

from app.sales_analytics import (
    OpportunityInput,
    LeadInput,
    calculate_conversion,
    calculate_forecast,
    calculate_velocity,
    calculate_pipeline,
    calculate_lead_priorities,
)


class SalesAnalyticsTests(unittest.TestCase):

    def setUp(self):
        now = datetime.now(timezone.utc)
        self.opportunities = [
            OpportunityInput(
                id="1", amount=100000, currency="INR",
                status="WON", stage="Closed Won",
                createdAt=now - timedelta(days=30),
                closedAt=now,
            ),
            OpportunityInput(
                id="2", amount=200000, currency="INR",
                status="OPEN", stage="Negotiation",
                probability=60,
            ),
            OpportunityInput(
                id="3", amount=5000, currency="USD",
                status="OPEN", stage="Proposal",
                probability=50,
            ),
            OpportunityInput(
                id="4", amount=50000, currency="INR",
                status="LOST", stage="Closed Lost",
            ),
        ]

    def test_conversion(self):
        result = calculate_conversion(self.opportunities)
        self.assertEqual(result["won"], 1)
        self.assertEqual(result["lost"], 1)
        self.assertEqual(result["conversionRate"], 50)

    def test_forecast_keeps_currencies_separate(self):
        result = calculate_forecast(self.opportunities)
        self.assertEqual(result["openOpportunityCount"], 2)
        self.assertEqual(result["byCurrency"]["INR"]["weightedValue"], 120000)
        self.assertEqual(result["byCurrency"]["USD"]["weightedValue"], 2500)

    def test_velocity(self):
        result = calculate_velocity(self.opportunities)
        self.assertEqual(result["averageSalesCycleDays"], 30)
        self.assertGreater(result["salesVelocityPerDay"], 0)

    def test_pipeline_groups_stages(self):
        result = calculate_pipeline(self.opportunities)
        self.assertEqual(len(result), 2)
        self.assertTrue(any(x["stage"] == "Negotiation" for x in result))

    def test_lead_priority_order(self):
        leads = [
            LeadInput(id="1", name="Low", score=20, source="Unknown"),
            LeadInput(
                id="2", name="High", score=90,
                source="Referral", daysSinceCreated=1, engagement=100,
            ),
        ]
        result = calculate_lead_priorities(leads)
        self.assertEqual(result[0]["id"], "2")
        self.assertEqual(result[0]["priority"], "HIGH")

    def test_empty_inputs(self):
        self.assertEqual(calculate_conversion([])["conversionRate"], 0)
        self.assertEqual(calculate_forecast([])["openOpportunityCount"], 0)
        self.assertEqual(calculate_velocity([])["salesVelocityPerDay"], 0)


if __name__ == "__main__":
    unittest.main()
