# Comparison with the reference

Compared on 28 and 29 December 2026 in the same browser at the same size and zoom, using the private reference site while signed in. No order, booking or setting was changed there.

## Layout and type

For every visible element, position, size, font, weight, line height, spacing, colour and border were read from both sites and compared.

| Screen | Widths | Result |
| --- | --- | --- |
| Homepage | 360, 390, 700, 760, 768, 1024, 1100, 1440 | Identical |
| Menu and basket | 360, 390, 700, 760, 768, 1100, 1440 | Identical, apart from the added button around a dish name in the basket. On 29 December 2026 the owner had "Swiggy listing photo" and "Dish reference photo" taken off the menu cards. The dish window still names the source |
| Staff desk, all eight sections | 390, 1440 | Styles identical. Contents differ because the test records differ |
| Privacy | 1440 | Identical style, two reworded paragraphs |
| Booking dialog | Desktop | Identical, including its place at the top left |

Screens of this build are in `docs/screens`, named by screen and width. They cover loading, empty, failed and successful states. Screens of a checkout with a payment provider do not exist yet, because no provider is connected.

## Automatic checks

The browser journey checks 24 screens of the first release and 5 of the later features, most of them at 320, 360, 390, 768, 1024 and 1440 pixels wide. Phone-only states are checked at 320, 360 and 390. It found no sideways scrolling, cut-off text, unnamed control, missing image description or repeated id. Dialogs keep keyboard focus and return it when closed. A width of 320 also stands for 400% zoom on a 1280-pixel screen.

**Contrast.** Some small grey texts are below the recommended 4.5 to 1. They use the reference's own colours, so they were kept. Making them pass means choosing slightly darker greys.

| Text | Measured |
| --- | --- |
| Steps of an order that have not started | 2.29 |
| "Online payments unavailable" | 2.90 |
| Note at the foot of the staff menu | 3.76 |
| Count beside "Your meal" | 3.94 |
| Diet and allergen line in a dish | 4.35 |
| Small notes on tinted cards | 4.40 to 4.45 |

## Speed

Measured on this computer with the finished build and two test browsers running, so they show that nothing is slow, not how a hosted site will perform.

| Measure | Result |
| --- | --- |
| Menu page, first visit, slow phone connection (1.6 Mbit/s, 150 ms delay) | Main content in about 1.1 s, 422 KB, 5 of 24 photos loaded before scrolling |
| Homepage | Main content in about 1.4 s |
| Layout movement while loading | 0 |
| Full menu from the database | Typically 44 ms, slow case 67 ms |
| Staff desk data | Typically 40 ms, slow case 54 ms |

## Not checked

- A real iPhone and a real Android phone, including their Georgia and Arial replacements.
- Scanning a printed card with a phone camera. All 12 codes were decoded from the page image and open the right table.
- Browsers other than Edge.
