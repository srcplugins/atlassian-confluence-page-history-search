# Page History Search for Confluence

[![Check](https://github.com/srcplugins/atlassian-confluence-page-history-search/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/srcplugins/atlassian-confluence-page-history-search/actions/workflows/check.yml?query=branch%3Amain)

**Search the version history of a Confluence page.**

Find when a sentence was added to a page, and when it was removed. Search a page's versions for a word or phrase, see each version that contains it and open that version in Confluence.

## Features

- **Search a page's versions.** On a page, open **More actions (•••) → Apps → Search page history**, enter a word or phrase and select **Search** or press Enter. On a space's overview, the same menu searches the space's home page. The app searches the page text and the page title of each of the newest 1,000 versions.
- **See when text appeared and disappeared.** The summary says which version the phrase first appeared in, and which it was last present in or that it's **Still on the page**.
- **Open the version that matters.** Each matching version, newest first, shows its date, author, version comment and the phrase highlighted in context and, when it occurs more than once, how many times. **Title** marks a version whose title held the phrase. Select **Version** and its number to open that version in a new tab.
- **Search again without waiting.** The page's history is read once, when you first search, and kept while the dialog is open, so later phrases are answered at once. A version saved after your first search isn't included until you open the dialog again.

Matching ignores case and extra spaces, and finds the phrase inside longer words ("plan" finds "planning"). The app searches the words a reader sees in a version's stored text, and dates and status labels too. A date is searched as Confluence stores it, year-month-day (2026-12-12), whatever format the page shows it in. A link's own text is searched. A link the editor shows as a card holds only the page's address, so the title it shows isn't searched; a link stored with only the linked page's or blog post's title, as pages written through the API or the legacy editor have, is searched by that title as it was when the version was saved. Formatting, link addresses, other macro settings, task status and mentions aren't searched, and neither is what a macro shows from elsewhere, such as an included page. A phrase can match across the end of one paragraph or table cell and the start of the next. Version comments are shown but not searched. A phrase can be up to 200 characters.

On a page with more than 1,000 versions, only the newest 1,000 are searched and the summary names the earliest match among them. A page whose versions hold more than 25 million characters of distinct text is searched from the newest version back as far as that allows, and the dialog says so. A page whose newest version alone holds more than 25 million characters of text can't be searched, and the dialog says so.

Works on pages in global and personal spaces. Blog posts, live docs and whiteboards aren't supported: on a blog post the menu item says the app works on pages only.

For usage and troubleshooting, see the [website documentation](https://srcplugins.com/plugins/atlassian/page-history-search-for-confluence/).

## Changes to Confluence

Installation adds **Search page history** to the **Apps** menu in **More actions**, on pages, blog posts and space overviews. Searching only reads: the app changes no pages, versions or spaces, and uninstalling leaves them as they were.

## Permissions

Everything runs as you, in your browser. You need the space's **View** permission, and the page's restrictions must let you view it; Confluence refuses a page you can't view, including its earlier versions.

| Scope | Purpose |
| --- | --- |
| `read:page:confluence` | Read the current page's versions as you, with their text, titles and comments. |

Rovo: not applicable. The app adds no Rovo agents or actions.

## Data

The app reads the current page's versions in your browser and keeps them only while the dialog is open. It has no backend and no app storage, sends nothing outside Atlassian and logs no page content. Closing the dialog discards what it read.

## Support

For questions, bug reports, or feature requests, email **support@srcplugins.com** or open an issue on [**GitHub**](https://github.com/srcplugins/atlassian-confluence-page-history-search/issues).

## License

Licensed under the [Apache License 2.0](LICENSE.md).

Third-party components and licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
