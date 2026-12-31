# Guided Processing – Mono, OSC, Multichannel

**[Magyar](#magyar) | [English](#english)**

## Magyar

![Az élesítés lépése: három változat egymás mellett, a javasolt megjelölve](images/screenshot-hu.png)

*A mono script élesítési lépése: Sh2-114, H-alfa*

PixInsight scriptek, amelyek lépésről lépésre végigvezetnek egy kép kidolgozásán:

- **Guided Mono Processing**: mono képekhez (H-alfa, OIII, SII, luminancia vagy más szűrő)
- **Guided OSC Processing**: színes kamera (OSC) képeihez, szélessávú vagy kétsávos szűrővel
- **Guided Multichannel Processing**: több keskenysávú szűrő képeihez: H-alfa + SII + OIII, H-alfa + OIII vagy H-alfa + SII, ha van, RGB csillagokkal
- **Guided Star Recombination**: kis kiegészítő, amely egy csillagtalan kész képre teszi vissza az RGB csillagokat

Minden lépésnél 2–5 változatot mutat egymás mellett, megjelöli, melyiket javasolja, és leírja, miért. Te választasz, a script megy tovább.

> **Tesztváltozat.** Valódi képen a mono scriptet eddig egy H-alfa Sh2-114 felvételen (254/1200 Newton, ASI1600MM), az OSC scriptet három ködfelvételen, köztük az IC 1795-ön és az M42-n, a többcsatornás scriptet hét célponton (Sh2-171, Sh2-114, IC 1396A, IC 1805, Sh2-173, NGC 6888 és NGC 7822) próbáltuk. Az eredeti képhez a scriptek nem nyúlnak.

### Ami kell hozzá

- PixInsight 1.9.4 vagy újabb
- BlurXTerminator, NoiseXTerminator és StarXTerminator
- egy lineáris (még nem nyújtott) master: mono, illetve az OSC scripthez debayerezett színes
- a többcsatornás scripthez legalább két lineáris, egymásra regisztrált, azonos méretű mono master: H-alfa, és mellé SII vagy OIII
- az OSC script SPCC-kalibrációjához asztrometriai megoldás a képen (ImageSolver) és telepített Gaia DR3/SP adatbázis. Ezek nélkül egyszerűbb színkalibrációval fut.

### Telepítés PixInsightból (ajánlott)

1. Nyisd meg a **Resources > Updates > Manage Repositories** ablakot.
2. Kattints az **Add** gombra, és add meg ezt a címet, a végén a perjellel együtt:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. **OK**, majd **Resources > Updates > Check for Updates**.
4. Fogadd el a frissítést, és indítsd újra a PixInsightot.
5. A scriptek itt lesznek: **Script > Utilities > Guided Processing**.

A tároló nincs aláírva, ezért a PixInsight letöltés előtt figyelmeztet. Ez várható. Az új változatokat később ugyanígy, a Check for Updates kínálja fel.

### Használat telepítés nélkül

Töltsd le a kívánt fájlt (Download raw file): [GuidedMonoProcessing.js](GuidedMonoProcessing.js), [GuidedOSCProcessing.js](GuidedOSCProcessing.js), [GuidedMultichannelProcessing.js](GuidedMultichannelProcessing.js) vagy [GuidedStarRecombination.js](GuidedStarRecombination.js), majd indítsd a **Script > Execute Script File** ponttal.

### Használat

Nyisd meg a lineáris mastert, legyen az az aktív kép, és indítsd el a scriptet. A többcsatornás script az elején megkérdezi, melyik kép melyik szűrővel készült. A nyelvet az ablak jobb felső sarkában válthatod (**HU / EN**), a script megjegyzi a választásodat. A végén mentsd el a kész képet, mert a script nem menti.

### A mono script lépései

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Szélek levágása | Crop |
| 2 | Élesítés | BlurXTerminator |
| 3 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 4 | Háttér kiegyenlítése | GradientCorrection |
| 5 | Zajszűrés | NoiseXTerminator |
| 6 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 7 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 8 | Porfelhők kiemelése | CurvesTransformation |
| 9 | Helyi kontraszt | LocalHistogramEqualization |
| 10 | Végső kontraszt | CurvesTransformation |
| 11 | Utolsó zajszűrés | NoiseXTerminator |
| 12 | Csillagok visszatétele | HistogramTransformation, PixelMath |

### Az OSC script lépései

![IC 1795, a Halfej-köd, a Guided OSC Processing scripttel kidolgozva](images/ic1795-osc.jpg)

*IC 1795 (Halfej-köd), OSC, kétsávos kalibrációval*

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Színkalibráció | SpectrophotometricColorCalibration vagy ColorCalibration |
| 2 | Zöld elszíneződés | SCNR |
| 3 | Szélek levágása | Crop |
| 4 | Élesítés | BlurXTerminator |
| 5 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 6 | Háttér kiegyenlítése | GradientCorrection |
| 7 | Zajszűrés | NoiseXTerminator |
| 8 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 9 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 10 | Porfelhők kiemelése | CurvesTransformation |
| 11 | Helyi kontraszt | LocalHistogramEqualization |
| 12 | Végső kontraszt | CurvesTransformation |
| 13 | Telítettség | CurvesTransformation |
| 14 | Utolsó zajszűrés | NoiseXTerminator |
| 15 | Csillagok visszatétele | HistogramTransformation, SCNR, PixelMath |

**Színkalibráció:** az SPCC szélessávú és kétsávos (H-alfa + OIII) módban is lefut, és a script azt javasolja, amelyik jobban illik a csillagokhoz. Ha a kép asztrometriai megoldása hibás, az SPCC eredményét elveti, és az ImageSolver újrafuttatását kéri. A szélessávú mód Sony színes szenzorral számol; más szenzorhoz a fájl elején a `spccSzurok` sort kell átírni.

### A többcsatornás script lépései

![Sh2-171, a Teddy Bear-köd, SHO palettával](images/sh2-171-sho.jpg)

*Sh2-171 (Teddy Bear-köd), H-alfa + SII + OIII, SHO paletta*

![Sh2-114 H-alfa és SII képből, RGB csillagokkal](images/sh2-114-ha-sii.jpg)

*Sh2-114, H-alfa + SII, vörös köd paletta, RGB csillagok*

![IC 1396A, az Elefántormány-köd, SHO palettával](images/ic1396a-sho.jpg)

*IC 1396A (Elefántormány-köd), H-alfa + SII + OIII, SHO paletta*

![NGC 7822 SHO palettával, RGB csillagokkal](images/ngc7822-sho.jpg)

*NGC 7822, H-alfa + SII + OIII, SHO paletta, RGB csillagok*

A részletet egy éles mono kép adja (többnyire a H-alfa), a színt a kissé elmosott csatornák, a csillagok pedig a végén, külön kerülnek vissza.

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Szélek levágása | Crop |
| 2 | Élesítés | BlurXTerminator |
| 3 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 4 | Köd élesítése (csak ha a 2. lépésben a „Csak csillagjavítás” volt a választás) | BlurXTerminator |
| 5–7 | Háttér csatornánként | GradientCorrection |
| 8 | Zajszűrés | NoiseXTerminator |
| 9 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 10 | Részletkép | PixelMath |
| 11 | Fényes részek visszahúzása | CurvesTransformation vagy HDRMultiscaleTransform |
| 12 | Helyi kontraszt | LocalHistogramEqualization |
| 13 | Végső kontraszt | CurvesTransformation |
| 14 | Porfelhők | CurvesTransformation |
| 15 | Csatornák összehangolása | LinearFit |
| 16 | Paletta | PixelMath |
| 17 | Színátmenet kiegyenlítése | GradientCorrection |
| 18 | Zöld elszíneződés | SCNR |
| 19 | Lila elszíneződés | Invert, SCNR |
| 20 | Por és háttér színe | ColorSaturation vagy CurvesTransformation |
| 21 | Színek elmosása | Convolution |
| 22 | Egyesítés és telítettség | LRGBCombination, CurvesTransformation |
| 23 | Utolsó zajszűrés | NoiseXTerminator |
| 24 | Csillagok visszatétele | HistogramTransformation, SCNR, PixelMath |
| 25 | Csillagok színe | CurvesTransformation, PixelMath |

**Paletták:** három csatornával SHO, Foraxx, HSO és HOO; H-alfa + OIII képből HOO és dinamikus HOO; H-alfa + SII képből vörös köd, meleg vörös köd, HSS és SHH. A **Saját keverés...** gombbal százalékban is megadhatod, melyik csatornából mennyi kerüljön a vörösbe, a zöldbe és a kékbe.

**Választások listája:** a végén a script a H-alfa kép mappájába egy szövegfájlt ment, benne minden lépéssel, a választásoddal és a javaslattól való eltérésekkel.

**Asztrometria:** a többcsatornás script és a Guided Star Recombination kész képei nem kapják meg az eredeti kép asztrometriai megoldását és FITS-kulcsszavait, mert a visszaírásuk nagyon lassú lehet, vagy lefagyaszthatja a PixInsightot. Ha kell az asztrometria, futtasd le a kész képen az ImageSolvert; az objektum nevét és a fókusztávolságot ilyenkor neked kell megadnod.

**Háttér:** ha a köd az egész képet kitölti, a script nem tudja biztosan megkülönböztetni a háttértől. Ezeknél a lépéseknél a saját szemednek higgy.

**Guided Star Recombination:** nyisd meg a csillagtalan kész képet (`_kidolgozott` vagy `_processed` végű név) és a lineáris RGB csillagképet (`_csillagok_RGB` vagy `_stars_RGB` végű név). Ezeket a többcsatornás script nyitja meg, ha a csillagok előtt a „Befejezés itt” gombot nyomod.

### Mindegyik scripthez

Bármikor visszaléphetsz, és a nyújtáson (a többcsatornásnál a részletkép, a paletta és az egyesítés lépésén is) kívül bármelyik lépést kihagyhatod. A képeket görgővel nagyíthatod, húzással mozgathatod, és mindegyik együtt mozog.

Az élesítés és a zajszűrés változatai egy kivágaton készülnek, a kiválasztott a teljes képen fut le. A többcsatornás script előtte megkérdezi, a kép melyik részén próbálja ki a változatokat: kattints oda, ami érdekel. A **Súgó** gomb erre az oldalra vezet. Az értékeket a fájlok elején, a BEÁLLÍTÁSOK résznél írhatod át.

### Hibajelzés

Nyiss egy hibajegyet az Issues fülön, és írd meg:

- a PixInsight verzióját
- a konzol piros sorait
- a konzol végén lévő „A választásaid” listát
- melyik scriptet használtad, milyen szűrővel és milyen témáról készült a kép

### Készítette

Ötlet, tesztelés: Catpool72. A kódot a Claude nevű MI írta.

---

## English

![The sharpening step: three variants side by side, with the recommended one marked](images/screenshot-en.png)

*The sharpening step of the mono script: Sh2-114, H-alpha*

PixInsight scripts that guide you step by step through processing an image:

- **Guided Mono Processing**: for mono images (H-alpha, OIII, SII, luminance or any other filter)
- **Guided OSC Processing**: for one-shot-color (OSC) images, broadband or dual-band
- **Guided Multichannel Processing**: for several narrowband filters: H-alpha + SII + OIII, H-alpha + OIII or H-alpha + SII, with optional RGB stars
- **Guided Star Recombination**: a small helper that puts RGB stars back onto a finished starless image

At each step it shows 2–5 variants side by side, marks the one it recommends and explains why. You choose, and the script moves on.

> **Test version.** On real data, the mono script has so far been tried on an H-alpha image of Sh2-114 (10" f/4.7 Newtonian, ASI1600MM) the OSC script on three nebula images, including IC 1795 and M42, and the multichannel script on seven targets (Sh2-171, Sh2-114, IC 1396A, IC 1805, Sh2-173, NGC 6888 and NGC 7822). The scripts never modify your original image.

### Requirements

- PixInsight 1.9.4 or newer
- BlurXTerminator, NoiseXTerminator and StarXTerminator
- a linear (unstretched) master: mono, or debayered color for the OSC script
- for the multichannel script, at least two linear, registered mono masters of the same size: H-alpha plus SII or OIII
- for SPCC in the OSC script, an astrometric solution (ImageSolver) and an installed Gaia DR3/SP database. Without them it falls back to a simpler color calibration.

### Installing from PixInsight (recommended)

1. Open **Resources > Updates > Manage Repositories**.
2. Click **Add** and enter this address, including the trailing slash:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. Click **OK**, then run **Resources > Updates > Check for Updates**.
4. Apply the update and restart PixInsight.
5. The scripts appear under **Script > Utilities > Guided Processing**.

The repository is unsigned, so PixInsight shows a warning before downloading. This is expected. Check for Updates will also offer later versions.

### Running without installing

Download [GuidedMonoProcessing.js](GuidedMonoProcessing.js), [GuidedOSCProcessing.js](GuidedOSCProcessing.js), [GuidedMultichannelProcessing.js](GuidedMultichannelProcessing.js) or [GuidedStarRecombination.js](GuidedStarRecombination.js) (Download raw file) and run it with **Script > Execute Script File**.

### Using it

Open the linear master, make it the active image and start the script. The multichannel script first asks which image was taken with which filter. It starts in Hungarian: click **EN** in the top right corner of the window to switch to English. The script remembers your choice.

Save the finished image at the end, because the script does not save it.

### Steps of the mono script

| # | Step | PixInsight process |
|---|---|---|
| 1 | Crop edges | Crop |
| 2 | Sharpening | BlurXTerminator |
| 3 | Star removal | StarXTerminator, PixelMath |
| 4 | Gradient removal | GradientCorrection |
| 5 | Noise reduction | NoiseXTerminator |
| 6 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 7 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 8 | Dust and faint detail | CurvesTransformation |
| 9 | Local contrast | LocalHistogramEqualization |
| 10 | Final contrast | CurvesTransformation |
| 11 | Final noise reduction | NoiseXTerminator |
| 12 | Star recombination | HistogramTransformation, PixelMath |

### Steps of the OSC script

![IC 1795, the Fish Head Nebula, processed with Guided OSC Processing](images/ic1795-osc.jpg)

*IC 1795 (Fish Head Nebula), OSC, dual-band calibration*

| # | Step | PixInsight process |
|---|---|---|
| 1 | Color calibration | SpectrophotometricColorCalibration or ColorCalibration |
| 2 | Green cast | SCNR |
| 3 | Crop edges | Crop |
| 4 | Sharpening | BlurXTerminator |
| 5 | Star removal | StarXTerminator, PixelMath |
| 6 | Gradient removal | GradientCorrection |
| 7 | Noise reduction | NoiseXTerminator |
| 8 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 9 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 10 | Dust and faint detail | CurvesTransformation |
| 11 | Local contrast | LocalHistogramEqualization |
| 12 | Final contrast | CurvesTransformation |
| 13 | Saturation | CurvesTransformation |
| 14 | Final noise reduction | NoiseXTerminator |
| 15 | Star recombination | HistogramTransformation, SCNR, PixelMath |

**Color calibration:** SPCC runs in both broadband and dual-band (H-alpha + OIII) mode, and the script recommends the one that fits the stars better. If the astrometric solution of the image is wrong, it rejects the SPCC result and asks you to run ImageSolver again. Broadband mode assumes a Sony color sensor; for other sensors, edit the `spccSzurok` line at the top of the file.

### Steps of the multichannel script

![Sh2-171, the Teddy Bear Nebula, in the SHO palette](images/sh2-171-sho.jpg)

*Sh2-171 (Teddy Bear Nebula), H-alpha + SII + OIII, SHO palette*

![Sh2-114 from H-alpha and SII with RGB stars](images/sh2-114-ha-sii.jpg)

*Sh2-114, H-alpha + SII, red nebula palette, RGB stars*

![IC 1396A, the Elephant's Trunk Nebula, in the SHO palette](images/ic1396a-sho.jpg)

*IC 1396A (Elephant's Trunk Nebula), H-alpha + SII + OIII, SHO palette*

![NGC 7822 in the SHO palette with RGB stars](images/ngc7822-sho.jpg)

*NGC 7822, H-alpha + SII + OIII, SHO palette, RGB stars*

A sharp mono image (usually H-alpha) provides the detail, slightly blurred channels provide the color, and the stars are added back separately at the end.

| # | Step | PixInsight process |
|---|---|---|
| 1 | Crop edges | Crop |
| 2 | Sharpening | BlurXTerminator |
| 3 | Star removal | StarXTerminator, PixelMath |
| 4 | Nebula sharpening (only if “Star correction only” was chosen in step 2) | BlurXTerminator |
| 5–7 | Background, per channel | GradientCorrection |
| 8 | Noise reduction | NoiseXTerminator |
| 9 | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 10 | Detail image | PixelMath |
| 11 | Highlight compression | CurvesTransformation or HDRMultiscaleTransform |
| 12 | Local contrast | LocalHistogramEqualization |
| 13 | Final contrast | CurvesTransformation |
| 14 | Dust clouds | CurvesTransformation |
| 15 | Channel matching | LinearFit |
| 16 | Palette | PixelMath |
| 17 | Color gradient removal | GradientCorrection |
| 18 | Green cast | SCNR |
| 19 | Magenta cast | Invert, SCNR |
| 20 | Dust and background tone | ColorSaturation or CurvesTransformation |
| 21 | Color blur | Convolution |
| 22 | Combination and saturation | LRGBCombination, CurvesTransformation |
| 23 | Final noise reduction | NoiseXTerminator |
| 24 | Star recombination | HistogramTransformation, SCNR, PixelMath |
| 25 | Star color | CurvesTransformation, PixelMath |

**Palettes:** SHO, Foraxx, HSO and HOO with three channels; HOO and dynamic HOO from H-alpha + OIII; red nebula, warm red nebula, HSS and SHH from H-alpha + SII. With the **Custom mix...** button you can set how many percent of each channel goes into red, green and blue.

**List of choices:** at the end the script saves a text file in the folder of the H-alpha image, with every step, your choice and where it differed from the recommendation.

**Astrometry:** the finished images of the multichannel script and Guided Star Recombination do not carry over the astrometric solution or the FITS keywords of the original, because writing them back can be very slow or freeze PixInsight. If you need a solution, run ImageSolver on the finished image; you will have to enter the object name and the focal length yourself.

**Background:** when the nebula fills the whole frame, the script cannot reliably tell it from the background. Trust your own eyes in these steps.

**Guided Star Recombination:** open the finished starless image (name ending in `_processed`) and the linear RGB star image (name ending in `_stars_RGB`). The multichannel script opens both if you click "Finish here" before the star step.

### All scripts

You can go back at any time and skip any step except the stretch (in the multichannel script, also except the detail image, palette and combination steps). Zoom with the mouse wheel and drag to pan; all variants move together. The sharpening and noise reduction variants are computed on a crop, and the one you choose is then applied to the full image. The multichannel script first asks which part of the image to use for the preview: click the area you are interested in. The **Help** button leads to this page.

### Reporting problems

Open an issue and include:

- your PixInsight version
- the red lines from the process console
- the "Your choices" list printed at the end of the console
- which script you used, the filter and the target

### Credits

Idea and testing: Catpool72. The code was written by Claude, an AI model.
