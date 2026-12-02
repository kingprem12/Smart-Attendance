# Store assets

What each directory is for, because the sizes are not interchangeable and a
wrong one is rejected at upload with an unhelpful message.

| Directory | Store | Size | Notes |
|---|---|---|---|
| `play/` | Google Play | 1080×2412 | Captured on the Realme handset |
| `appstore/6.9/` | App Store, iPhone 6.9" | 1320×2868 | iPhone 17 Pro Max simulator |
| `appstore/6.5/` | App Store, iPhone 6.5" | 1284×2778 | Scaled from 6.9 and centre-cropped |
| `appstore/ipad13/` | App Store, iPad 13" | 2064×2752 | iPad Pro 13-inch simulator |

The iPad slot is only required because the Xcode target still lists iPad among
its supported destinations. Removing it would drop the requirement — and the
design risk of a phone layout on a 13-inch screen — at the cost of a new build.

`icon-512.png` and `feature-graphic-1024x500.png` are drawn by
`scripts/generate-app-icons.py`, not by a generative model. Play's AI asset
declaration is therefore "Don't label assets".

## Shooting new screenshots

Release build, so it points at production and hides the API address:

    npx react-native run-ios --mode Release --simulator "iPhone 17 Pro Max"
    xcrun simctl io booted screenshot store-assets/appstore/6.9/01-home.png

Only one simulator may be booted at a time. With two, input is delivered to the
wrong device and every tap silently does nothing.

## What is deliberately absent

No `.aab` or `.apk` — build outputs, reproducible, and 23 MB each.

No profile screenshot. Asha's profile photograph shows around eight
identifiable people, none of whom agreed to appear on a public store listing.
