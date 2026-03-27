const axios = require('axios');
const cheerio = require('cheerio');

const scrapeUrlContent = async (url) => {
    try {
        const { data } = await axios.get(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            }
        });
        const $ = cheerio.load(data);

        // Remove script, style, and navigation elements to clean up text
        $('script, style, nav, footer, header').remove();

        const text = $('body').text().replace(/\s+/g, ' ').trim();
        return text.substring(0, 5000); // Limit context length
    } catch (error) {
        console.error('Error scraping URL:', error.message);
        throw new Error(`Failed to scrape URL: ${error.message}`);
    }
};

module.exports = {
    scrapeUrlContent
};
