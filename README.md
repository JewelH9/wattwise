# WattWise

**A low-cost home energy monitor that shows what your electricity costs, what is wasting it, and when something looks wrong.**

WattWise measures your power with a small ESP32 device, sends the readings over Wi-Fi to the cloud, and shows them in a website and an Android app. It is built for Indian electricity bills.

Website: [wattwise-nine-omega.vercel.app](https://wattwise-nine-omega.vercel.app/welcome)
Android app: https://github.com/JewelH9/wattwise/releases/latest

## What is WattWise?

Most people only find out how much power they used when the bill arrives. WattWise shows your usage while it happens, predicts your bill in the middle of the month, tells you before you cross into a higher tariff slab, and points out things that waste power.

It costs about ₹1,500 to ₹2,000 in parts and has no subscription.

It is a **meter**, not a smart plug. It watches and reports, and never switches anything on or off. Any savings come from what you do after you see the numbers.

## What you can do with it

- **Live usage:** power, voltage, current, frequency and power factor, updated every few seconds.
- **Bill tracking:** your bill so far, a prediction for the end of the cycle with a likely range, and a budget bar.
- **Tariff ladder:** how many units are left before your rate goes up, and the date you will reach that point at your current pace.
- **Always-on cost:** what your home uses when nothing seems to be on, and what that costs each month.
- **Biggest power events:** the heavy loads of the week (for example an air conditioner), how long they ran, and what they cost.
- **Power quality:** a 7-day check of voltage, grid frequency and power factor, with the lowest and highest voltage and when it happened.
- **Alerts:** voltage sags and spikes, and unusual use once the AI has learned your home.
- **History and Analysis pages:** when you use power, day by day and week by week.
- **Sharing:** up to 5 accounts can follow one device. The owner can rename it, remove people, or start it again from zero.
- **Website and Android app:** the same login and data on both. iPhone users can use the website.
- **Safe through Wi-Fi drops:** the device keeps about 30 minutes of readings and sends them when the connection comes back.
- **Setup guide:** a step-by-step page inside the app for people who have never done this, with a tool that writes the device's settings file for you.

![Website](docs/welcome.jpg)
![Dashboard](docs/dashboard.jpg)
![Analysis](docs/analysis.jpg)

## How WattWise is different from products you can buy today

There are good products on the market already. This is how they compare.

|                                   | WattWise                                                          | Smart plugs with power metering     | Panel monitors (Sense, Emporia Vue)                                                 | Wi-Fi clamp meters (Tuya type)      |
| --------------------------------- | ----------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------- |
| About what it costs               | ₹2,000 to ₹2,500 in parts. You build it.                          | ₹800 to ₹1,400 per plug             | About US$200 to $300                                                                | About ₹3,000                        |
| What it measures                  | Everything on one line (a room, a flat, one appliance)            | One appliance per plug              | Whole home. Emporia also measures each circuit.                                     | Everything on one line              |
| Knows which appliance is on       | No. It spots big loads and guesses from their shape.              | Yes, one plug per appliance         | Sense tries to detect appliances and is not perfect. Emporia measures each circuit. | No                                  |
| Built around Indian tariff slabs  | Yes: slabs, billing day, rupees, units left before the rate rises | Not found in the products I checked | Not found in the products I checked                                                 | Not found in the products I checked |
| Explains itself in plain language | Yes: alerts, forecast range, AI learning progress                 | Usage numbers                       | Usage and detected devices                                                          | Live numbers                        |
| Open source                       | Yes                                                               | No                                  | No (some can run community firmware)                                                | No                                  |

**What is really different about WattWise**

1. **It is built for Indian bills.** It understands tariff slabs and your billing day, shows units left before the rate rises, and predicts the date you will cross the line. It works in rupees. The power-quality page uses Indian rules: the 6% voltage limit for low-voltage supply and the 49.90 to 50.05 Hz grid frequency band.
2. **It explains itself.** Alerts are written in plain sentences. The bill forecast shows a range that starts wide and narrows as it learns. The dashboard shows how many of the 21 learning days are done.
3. **It keeps a power-quality log.** If your voltage is often outside the allowed range, you have dates and times to show your electricity provider.
4. **It is open and cheap.** You can read all the code, run your own copy, and pay nothing to run it.
5. **It is honest about its limits.** See the Limits section below.

**Where the others are better**

- Smart plugs and circuit-level monitors measure individual appliances or circuits exactly. WattWise sees only the total on one line.
- Commercial products are tested and certified, come with support, and have more polished apps. WattWise is a hobby-grade build by one person.
- Smart plugs can also switch the appliance off. WattWise cannot.

_Prices are approximate and were checked in December 2026. They change. Sources:
[Sense vs Emporia comparison](https://www.itechguides.com/home-energy-monitors-compared-schneider-electric-vs-sense-vs-emporia/),
[Emporia Vue 3](https://emporiaenergy.com/blog/home-energy-monitor-comparison/),
[Smart home energy monitors in India](https://www.studiomatrx.org/guides/smart-home-energy-management-india),
[Smart plugs in India](https://desiutility.com/smart-home)._

## How it works

```
 Your appliances
       |
 [PZEM-004T sensor]    measures volts, amps, watts, frequency
       |
 [ESP32]               reads it every 5 seconds, keeps a copy if Wi-Fi drops
       |   Wi-Fi, HTTPS
 [Supabase cloud]      stores readings, logs people in, pushes live updates
       |
       +--> every 15 minutes: updates the bill forecast and always-on load
       +--> AI worker (Python, GitHub Actions): checks for unusual use
       |
 [Website and Android app]   dashboard, history, analysis, alerts
```

## What it is built with

| Part            | Technology                                                       |
| --------------- | ---------------------------------------------------------------- |
| Device          | ESP32 (Arduino C++) and a PZEM-004T V3.0 sensor                  |
| Cloud           | Supabase: Postgres database, login, live updates, scheduled jobs |
| Website and app | React, Vite, Recharts. Capacitor turns it into the Android app.  |
| AI worker       | Python, scikit-learn, run free on GitHub Actions                 |
| Hosting         | Vercel for the website, GitHub Releases for the APK              |

## How the AI part works

- **Bill forecast.** It adds the units you have used so far to the units you are expected to use in the rest of the cycle (your recent daily average, split into weekdays and weekends after two weeks). It turns that into rupees using your slabs. The range is wide at first because it has seen very little of your home.
- **Unusual-use alerts.** After 21 days, a model learns what is normal for your home. It is trained on faults that are injected into your own history, so it knows what "something left on" looks like. It watches things like the lowest power of the last hour, which a stuck-on appliance cannot hide from. A simple "very high power" rule runs alongside it.
- **How well it works.** I have only tested it on simulated data so far. In those tests it found about 58% of injected faults with fewer than one false alert a week, compared with about 43% for a fixed power limit. It was weakest at short night-time power surges. It has not been tested on many real homes yet.

## Get started

**Just want to use it?** Open the website and read the **Setup guide**. It takes you from buying the parts to your first reading, and assumes no experience.

**What you need:** an ESP32 board, a PZEM-004T V3.0 100A sensor with its CT coil, a plastic enclosure, a plug and socket, 1.0 mm² wire, a fuse, lever connectors, a multimeter and a phone charger.

**Where do the device ID and key come from?** The project owner creates them. Open a "Device request" issue on GitHub (the guide has a button). Never post a key in a public issue.

## Run your own copy

You need Node.js 22 or newer, a free Supabase account, and the Arduino IDE.

```bash
git clone https://github.com/JewelH9/wattwise.git
cd wattwise
```

1. **Database.** Create a Supabase project. In the SQL Editor, run the files in `supabase/migrations/` in order, from `001` to `010`.
2. **Website.** Create `web/.env`:
   ```
   VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=your public (anon) key
   VITE_SITE_URL=https://your-website-address
   ```
   Then run:
   ```bash
   cd web
   npm install
   npm run dev
   ```
3. **Make a device.** In the SQL Editor run `select public.provision_device('My device');`. It returns a device ID, a key and a pairing code.
4. **Firmware.** Open `firmware/wattwise/wattwise.ino` in the Arduino IDE (board: ESP32 Dev Module). Create `secrets.h` (the Setup guide page has a tool that writes it), set `USE_PZEM 1`, and upload.
5. **AI worker.** It runs on GitHub Actions. Add the repository secrets `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`. Never put the service key in the app or the firmware.
6. **Android app.**
   ```bash
   cd web
   npm run build
   npx cap sync android
   ```
   Open `web/android` in Android Studio and choose Build, then Generate Signed Bundle / APK. Keep your signing key outside the repository and back it up. If you lose it, you can never ship an update.

## Project structure

```
wattwise/
├── firmware/wattwise/     ESP32 code: reads the sensor and sends the data
├── hardware/              Circuit design and photos
├── supabase/migrations/   Database tables, security rules and functions (SQL)
├── web/                   Website and Android app (React and Capacitor)
├── ml/                    The AI: data generator, detectors and worker
├── tools/                 Helper scripts
├── docs/                  Diagrams and design notes
└── .github/workflows/     The scheduled AI worker
```

## Security

- Every user can see only their own data (row-level security in the database).
- A device proves who it is with a secret key. Only a scrambled copy (hash) of the key is stored.
- The ESP32 can call one database function and nothing else.
- Passwords are handled by Supabase Auth. Wrong pairing-code guesses are limited.

## Limits

- It measures **single-phase** supply at **one point**. It cannot tell you exactly which appliance is which.
- The PZEM-004T is a low-cost sensor, not a certified meter. Do not use it to argue about your bill. It cannot see very small loads (a few watts).
- The AI has only been checked on simulated data, and unusual-use alerts start after 21 days of learning.
- It runs on free plans, which have limits. Password-reset and sign-up emails need an email provider to be set up.
- The firmware skips checking the server's certificate (`setInsecure()`), which is fine for development. Pin the certificate before relying on it.
- The Android app is installed outside the Play Store. Android's rules for such apps are getting stricter in 2026 and 2027, so the website is the safe fallback.
- The person who runs the database can technically see all readings. They are not end-to-end encrypted.

## Safety

Mains electricity can kill. Build the sensor box only with help from an experienced person, never open your main electricity board yourself, and unplug the box before touching anything inside it. A plug-in box like this is for loads up to about 1,000 W.

## Questions and problems

Open an issue on GitHub. Please do not post passwords, keys or Wi-Fi details, because issues are public.

## License

MIT License

Copyright (c) 2026 JEWEL HOSSAIN
