# Log shift to 521: the Safari Shortcut

After you tap **Send** on your restaurant's tip site, tap **Share → Log shift to 521**. The Shortcut reads the summary on the page (date, total sales, charge tips, cash tips and everyone's tip-out line), opens 521 and logs your shift. The first time, you tap your own name; after that it's automatic. If 521 asks about cash or hours, that's because those are on in Settings → Tip income.

It only reads the page you're looking at. It doesn't click, sign in, or send anything to anyone but your own 521 app.

**Needs:** Safari on iPhone (not Chrome: only Safari lets a Shortcut read the page), the 521 app, and a W-2 workspace with tip income turned on.

## Make the Shortcut (about 2 minutes, once)

1. Open the **Shortcuts** app and tap **+**.
2. Name it **Log shift to 521** (tap the name at the top).
3. Tap the **ⓘ** button at the bottom and turn on **Show in Share Sheet**. Under **Share Sheet Types**, leave only **Safari web pages** on. Tap **Done**.
4. Tap **Add Action**, search for **Run JavaScript on Webpage**, and add it. It should read "Run JavaScript on *Shortcut Input*".
5. Tap the code box, select all of it, delete it, and paste the script from [tip-sheet-shortcut.js](tip-sheet-shortcut.js) (everything in that file).
6. Add a second action: search for **Open URLs**. It should read "Open *JavaScript Result*".
7. Tap **Done**.

The first time you run it, iPhone asks whether the Shortcut may run on the tips site. Tap **Allow**. iPhone may also ask whether to open 521; tap **Open**.

## Share it with coworkers

Once yours works: in the Shortcuts app, press and hold **Log shift to 521**, then tap **Share → Copy iCloud Link**. Anyone with the link taps it and then **Add Shortcut**, and they get the same Shortcut with no setup.

## If something goes wrong

- **"Couldn't read that tip sheet":** run it from the summary page you see after Send, once the page has fully loaded.
- **It asks "Which one is you?" every time:** check **Settings → Tip income → Name on tip-out sheet** matches your line, e.g. `Cajetan Hughes (HHC12391)`, or just your employee number.
- **The site changed its layout:** use the receipt button on **Add entry** in 521 and pick a screenshot instead. It works with any layout.
