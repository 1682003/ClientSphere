import unittest

from app.lead_processing import (
    ScoringConfig,
    process_leads,
    normalize_email,
    normalize_phone,
)


class LeadProcessingTests(unittest.TestCase):

    def setUp(self):
        self.config = ScoringConfig()

    def test_normalization(self):
        self.assertEqual(normalize_email(" TEST@Example.COM "), "test@example.com")
        self.assertEqual(normalize_phone("+91 98765-43210"), "919876543210")

    def test_valid_lead(self):
        result = process_leads(
            [{
                "firstName": "Aarav",
                "lastName": "Sharma",
                "email": "aarav@acme.test",
                "phone": "9876543210",
                "companyName": "Acme",
                "source": "Website",
            }],
            [],
            self.config,
        )
        self.assertEqual(result["summary"]["validRows"], 1)
        self.assertEqual(result["summary"]["invalidRows"], 0)
        self.assertGreater(result["results"][0]["score"], 0)

    def test_invalid_email(self):
        result = process_leads(
            [{
                "firstName": "Aarav",
                "lastName": "Sharma",
                "email": "wrong-email",
            }],
            [],
            self.config,
        )
        self.assertFalse(result["results"][0]["valid"])
        self.assertIn("Email format is invalid", result["results"][0]["errors"])

    def test_duplicate_detection(self):
        existing = [{
            "id": "existing-1",
            "firstName": "Aarav",
            "lastName": "Sharma",
            "email": "aarav@example.test",
            "phone": "9876543210",
            "companyName": "Acme",
        }]
        result = process_leads(
            [{
                "firstName": "Aarav",
                "lastName": "Sharma",
                "email": "AARAV@example.test",
                "phone": "9876543210",
                "companyName": "Acme",
            }],
            existing,
            self.config,
        )
        self.assertTrue(result["results"][0]["duplicate"])
        self.assertGreater(len(result["results"][0]["duplicateCandidates"]), 0)

    def test_batch_duplicate_detection(self):
        rows = [
            {"firstName": "Priya", "lastName": "Verma", "email": "priya@example.test"},
            {"firstName": "Priya", "lastName": "Verma", "email": "priya@example.test"},
        ]
        result = process_leads(rows, [], self.config)
        self.assertFalse(result["results"][0]["duplicate"])
        self.assertTrue(result["results"][1]["duplicate"])


if __name__ == "__main__":
    unittest.main()
