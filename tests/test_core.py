import unittest
from backend.crawler import make_summary, normalize_url, host_key, is_same_domain

class CrawlTraceCoreTests(unittest.TestCase):
    def test_url_validation(self):
        self.assertEqual(normalize_url('https://example.com/a#section'), 'https://example.com/a')
        with self.assertRaises(ValueError):
            normalize_url('file:///etc/passwd')

    def test_domain_scope(self):
        root = host_key('https://www.example.com')
        self.assertTrue(is_same_domain('https://docs.example.com/page', root))
        self.assertFalse(is_same_domain('https://example.com.attacker.test', root))

    def test_extract_summary(self):
        paragraphs = [
            {'text': 'Ancient communities developed agriculture and trade networks across the region over many centuries.'},
            {'text': 'Several kingdoms emerged and influenced language, art, architecture, science and cultural exchange.'}
        ]
        result = make_summary(paragraphs)
        self.assertTrue(result['summary'])
        self.assertTrue(result['key_points'])
        self.assertTrue(result['important_terms'])

    def test_empty_summary(self):
        result = make_summary([])
        self.assertEqual(result['key_points'], [])
        self.assertIn('No readable', result['summary'])

if __name__ == '__main__':
    unittest.main()
