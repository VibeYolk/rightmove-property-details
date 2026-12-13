# Rightmove Property Details Extension

This is an independently developed, unofficial browser extension. It is not affiliated with, partnered with, sponsored by, or endorsed by Rightmove. Rightmove's name and any associated trade marks are the property of their respective owners and are used only to identify the website with which the extension is intended to work. No permission or endorsement is implied.

This local test version for Chrome and Microsoft Edge displays property size in square metres, tenure, Council Tax band, ground rent, service charge and remaining lease on search result cards near the visible area of the page, without requiring you to open each property listing.

## Floorplan recognition in 1.6.0

The parser groups related lines, checks the units and identifies what each measurement covers before choosing a result. A single stated internal figure can be selected when separate measurements explain the larger total. The arithmetic only checks consistency. The extension never subtracts a garage to manufacture a missing internal figure or adds up room sizes.

If a plan shows conflicting totals, inconsistent units or unclear exclusions, the card keeps its original size status. Open **Review OCR text** when available to inspect up to eight relevant lines on the card. These lines can contain OCR mistakes. They are not saved in the session cache. Check the original plan before relying on an area.

Recognition covers common English labels, line breaks, punctuation and unit variants. New layouts, misread digits and missing labels can still cause errors. OCR runs locally on the first eligible image. PDF documents and measurements based on drawing scale are outside its scope.

The Node tests include generated combinations of labels, units, separators and exclusions, plus specific rejection cases. The test count describes text inputs, not the number of real floorplans checked.

## Changes in 1.5.0

- Cards show identifiable structured fields from the search page first. If a card already provides all six fields, the extension skips its detail request. Partial results are filled in from the detail page when available.
- Returning to a listing reuses its cached details and successful floorplan result immediately. Scrolling away cancels unstarted requests for that card when no other card needs them. Manual scans stay active. Changes to the page trigger a check of the affected cards.
- OCR starts initialising locally while an image request waits for its turn. [Tesseract.js 7](https://github.com/naptha/tesseract.js/releases/tag/v7.0.0) selects a bundled WebAssembly core for this device. [Structured clone messaging](https://developer.chrome.com/blog/structured-clone-messaging) lets supported browsers pass an image directly. Other browsers can fall back to an encoded image.
- The extension keeps the existing permissions and request interval. The first visit to an uncached listing may still take time.

## Before you use it

Sections 5.2 and 5.5 of [Rightmove's terms of use](https://www.rightmove.co.uk/c/terms-of-use/) restrict automated access and data extraction, and section 13.5 restricts extensions accessing platform images and other assets. This extension automatically requests property detail pages even when OCR is switched off. Using OCR also requests a floorplan image. Obtain prior written permission from Rightmove before using these features, and comply with any applicable terms and laws. If a request receives a 403 or 429 response, the extension stops making automatic requests for the current extension session, including after an idle background worker restarts; do not attempt to bypass access restrictions.

## Disclaimer

The extension is provided as a test version, **as is** and **as available**, without warranties of accuracy, completeness, availability, fitness for a particular purpose, or non-infringement, to the extent permitted by applicable law. It may fail, display outdated information, misread a floorplan or present an incorrect conversion. Website changes and service restrictions can also affect its operation.

Property listings, descriptions, floorplans and other third-party content may be subject to rights held by their respective providers or other rights holders. This project does not claim ownership of that content, and providing this extension does not grant permission to access, copy or redistribute it. Users are responsible for obtaining any necessary permissions and for their own use of the extension and third-party content. This notice does not override Rightmove's terms or grant rights on Rightmove's behalf.

The information shown is for convenience only and is not legal, financial, tax, surveying or property advice. Do not rely on it alone when deciding whether to purchase, rent or otherwise deal with a property. Check the original listing and confirm important details, charges, tenure, lease terms and measurements with the estate agent and an appropriately qualified professional.

To the extent permitted by applicable law, the maintainers are not liable for losses arising from use of or reliance on the extension. Nothing in this notice excludes or limits liability that cannot lawfully be excluded or limited. If you are unsure whether your intended use is permitted, obtain independent legal advice.

## Installation

Once you have permission, extract the supplied ZIP and locate the folder containing `manifest.json`.

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode** in the upper-right corner.
3. Click **Load unpacked** and select the extracted folder containing this README and `manifest.json`.
4. Open or refresh a Rightmove property sale or rental search results page. Scroll down to see the extra details.

If you have an older version installed, extract the new version, remove the old extension from the extensions page, load the new folder as described above, and refresh the Rightmove search results page. Alternatively, replace the files in the existing extension folder, click the extension's reload button on the extensions page, and then refresh the Rightmove search results page.

The extension is not published in the Chrome Web Store. It requests detail pages for the current search results from `www.rightmove.co.uk` and may request their floorplans from `media.rightmove.co.uk`; it does not send data to other websites. Detail and image requests share a minimum 1.5-second interval between starts. Only one detail request and one OCR task may run at a time.

The extension reuses up to 200 property records for 30 minutes from the original detail read. It keeps listing IDs, parsed fields, a floorplan URL when needed and the successful approximate area in memory using [browser session storage](https://developer.chrome.com/docs/extensions/reference/api/storage). It does not put images, HTML or the full OCR text in this cache. Expired entries are ignored and cleared on subsequent cache maintenance. The session cache clears when the browser restarts or the extension is reloaded, disabled or updated. The automatic OCR preference stays in local extension settings.

Automatic floorplan OCR is off by default. If a search result has a floorplan but no identifiable property size, click **Scan floorplan** on that card to scan just that property. You can also click the extension icon in the browser toolbar and enable **自动识别户型图面积** (automatically scan floorplans). When you turn it off again, queued automatic scans will not start and any automatic download in progress will be aborted. Recognition already running on your computer may finish, but its result will not update the card. Basic property details appear first, without waiting for image recognition.

During an uncached scan, the extension downloads one floorplan image for the property from `media.rightmove.co.uk` and recognises text locally using the bundled Tesseract engine and English language model. Neither the image nor the recognised text is sent to another OCR service. Recognition may take time. Floorplan image requests also constitute automated access, so obtain Rightmove's written permission first.

## Data limitations

- Council Tax shows the property's band, not the annual amount payable. The amount varies by local authority and personal circumstances.
- The extension shows information only when it is explicitly provided in the listing and the extension can recognise it. **Not found** means the extension could not find a recognisable value; it does not prove that the listing lacks the information or that a charge is zero. **Ask agent** means the source explicitly says to ask the agent. Extraction may miss or misread information, so check it with the agent before making a decision.
- When a scan is started manually or automatic scanning is enabled, the extension attempts to recognise an explicitly labelled total area for the entire property, such as Gross Internal Floor Area. Results are marked **floorplan OCR**, are approximate, and must be checked against the floorplan. It does not calculate the area of individual rooms or read PDFs. If it cannot recognise the total area, it keeps the original status and indicates that no total area was read.
- OCR also supports labels such as Total area, Total floor area, Approx. floor area and Approx. area, as well as a standalone line containing Approx. followed by an area. The last form can be ambiguous, so always check it against the original image. The extension excludes areas near room or garden labels and tries not to guess when there are multiple candidates or conflicting values in different units.
- Floorplan labels followed by `(APPROX.)` are supported. When a supported floorplan explicitly states an area excluding a garage or outbuilding, that area is displayed, with a note when restricted head height is also excluded. The extension does not subtract an area to guess a value. If the labels or totals are ambiguous, no value is selected.
- If the browser's extension worker restarts while a card is open, scanning checks the session cache before reloading the property details to recover an expired or missing floorplan link.
- The card displays area in square metres (sq m). Where a listing gives only square feet (sq ft), the extension converts the value and displays an approximate result. When the source provides a square-metre value, that value is used without replacing it with a conversion.
- An undisclosed ground rent does not mean there is no charge. Confirm the amount and payment period with the original documents and your solicitor.
- Service charge is separate from ground rent. Both may be payable; confirm charges and the remaining lease term with the agent and your solicitor.
- **Details could not be loaded** may be caused by network problems, changes to the website, access restrictions or a withdrawn listing. If a request is blocked, stop using the extension and contact Rightmove after obtaining permission.
- The website's structure can change, so this local test version may need updates. Uninstall the extension to stop using it.

The current version can distinguish image download failures, OCR engine failures, no recognised text and no area found. If recognition fails, make a note of the specific message shown on the card. Always check the result against the original image.

The OCR engine may encounter individual image regions that it cannot read even when recognition of the rest of the floorplan succeeds. Two known nonfatal diagnostics for these regions are logged at debug level; actual OCR failures are still reported.

## Testing status

Version 1.5.0 was loaded in an isolated Chrome for Testing profile with simulated search pages, detail responses and floorplans. Tests covered metric results, manual and automatic scans, card replacement, scrolling, cached revisits and pausing after a simulated HTTP 429. Node tests cover parsing, OCR diagnostics, cancellation, cache expiry and worker restart. Live Rightmove pages and Microsoft Edge have not been verified for this version. Website changes, network delays, image quality and hardware can all affect performance and results.

## Third-party components

The extension includes local OCR components. See [ocr/THIRD-PARTY.md](ocr/THIRD-PARTY.md) for their sources, licences and checksums. The code authored for this repository does not currently have a separate open-source licence; the licences for the third-party components continue to apply.
