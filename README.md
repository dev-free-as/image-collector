# Image Collector

A Chrome extension for collecting and organizing images from web pages.

Most existing image downloaders use popups that close as soon as you click anywhere on the page. Rescanning also clears the previous image list, making it inconvenient to collect images across multiple pages.

Image Collector solves these problems by using Chrome's side panel. The panel stays open on the right side of your browser, resizing the webpage to make room for it. It remains open even when you click on the page or navigate between pages.

## Features

- Scan images on web pages, including `blob:` and `data:` URLs, with optional CSS background image detection.
- Automatically detect and collect new images as you navigate between pages.
- Detect duplicate images by comparing file contents, even when their URLs are different.
- Filter images by dimensions, file size, and format.
- Reorder images using drag and drop or the ↑/↓ buttons.
- Click thumbnails to preview images at a larger size.
- Download individual images or export selected images as a ZIP or PDF file.
- Keep collected images in persistent browser storage, even after restarting Chrome.

All processing takes place locally on your device. No data is sent to external servers, and no third-party libraries are used.

## Installation

Image Collector is not yet available on the Chrome Web Store, so you will need to install it manually.

1. Download the latest ZIP file from [Releases](https://github.com/dev-free-as/image-collector/releases) and extract it. If you have cloned the repository, use the `extension` folder instead.
2. Navigate to `chrome://extensions` in Chrome.
3. Enable **Developer mode** in the upper-right corner.
4. Click **Load unpacked** and select the extension folder.
5. Pin **Image Collector** using the puzzle icon in the Chrome toolbar for easy access.

Requires Chrome 116 or later.

## Usage

Click the extension icon in the toolbar to open the side panel on the right. You can adjust its width by dragging the left edge of the panel.

Click **Scan** to collect images from the current page. To collect images across multiple pages, enable **Auto Detect** and simply navigate through the pages. If you disable **Accumulate**, the existing list will be cleared before each new scan.

Select the images you want to download, then click **Selected ZIP** or **Selected PDF**. Files are saved in the `image-collector` subfolder of your Downloads folder. When exporting to PDF, you can choose between original image dimensions and A4 page sizing.

If you see a message saying that the extension does not have permission to access the current page, click the toolbar icon again or select **Allow Site Access**.

If something goes wrong, open the **Logs** section at the bottom of the panel to help identify the issue.

## Limitations

- Only images that are actually rendered on the page can be collected. Images inside cross-origin iframes or graphics drawn directly onto a canvas cannot be collected.
- If a page has already revoked or removed an image URL, the displayed image is saved as a PNG instead. In this case, the saved file may differ from the original at the byte level.
- When exporting to PDF, non-JPEG images are converted to JPEG with a white background. Transparent areas will therefore appear white.
- Due to Chrome's security policies, the extension does not work on `chrome://` pages or the Chrome Web Store.

## Acceptable Use

This extension only reads images that have already been rendered on a webpage. It does not bypass DRM, authentication, or other access protection mechanisms, and there are no plans to implement such features.

Please use this extension only with images you have created or have permission to save. Users are responsible for ensuring that their use of the extension complies with applicable copyright laws, including restrictions on unauthorized downloading and distribution.

For more information about privacy, see [PRIVACY.md](PRIVACY.md).

## Development

The `extension` folder contains the extension source code. No build process is required. After modifying the files, simply reload the extension from `chrome://extensions` to apply your changes.

- `sidepanel.js`: Side panel interface and functionality.
- `content/collector.js`: Content script responsible for detecting and collecting images from web pages.
- `lib/`: IndexedDB storage and ZIP/PDF generation utilities.

To create a distributable ZIP package, run `npm run pack`. The generated package will be available in the `dist` folder.

Bug reports, feature requests, and suggestions are welcome through GitHub Issues.

## License

MIT
