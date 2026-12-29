# Guided Mono Processing & Guided OSC Processing

**[Magyar](#magyar) | [English](#english)**

## Magyar

![Az élesítés lépése: három változat egymás mellett, a javasolt megjelölve](images/screenshot-hu.png)

*A mono script élesítési lépése: Sh2-114, H-alfa*

Két PixInsight script, amelyek lépésről lépésre végigvezetnek egy kép kidolgozásán:

- **Guided Mono Processing**: mono képekhez (H-alfa, OIII, SII, luminancia vagy más szűrő)
- **Guided OSC Processing**: színes kamera (OSC) képeihez, szélessávú vagy kétsávos szűrővel

Minden lépésnél 2–5 változatot mutat egymás mellett, megjelöli, melyiket javasolja, és leírja, miért. Te választasz, a script megy tovább.

> **Tesztváltozat.** Valódi képen a mono scriptet eddig egy H-alfa Sh2-114 felvételen (254/1200 Newton, ASI1600MM), az OSC scriptet három ködfelvételen, köztük az IC 1795-ön és az M42-n próbáltuk. Az eredeti képhez a script nem nyúl.

### Ami kell hozzá

- PixInsight 1.9.4 vagy újabb
- BlurXTerminator, NoiseXTerminator és StarXTerminator
- egy lineáris (még nem nyújtott) master: mono, illetve az OSC scripthez debayerezett színes
- az OSC script SPCC-kalibrációjához asztrometriai megoldás a képen (ImageSolver) és telepített Gaia DR3/SP adatbázis. Ezek nélkül egyszerűbb színkalibrációval fut.

### Telepítés PixInsightból (ajánlott)

1. Nyisd meg a **Resources > Updates > Manage Repositories** ablakot.
2. Kattints az **Add** gombra, és add meg ezt a címet, a végén a perjellel együtt:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. **OK**, majd **Resources > Updates > Check for Updates**.
4. Fogadd el a frissítést, és indítsd újra a PixInsightot.
5. A két script itt lesz: **Script > Utilities > Guided Processing**.

A tároló nincs aláírva, ezért a PixInsight letöltés előtt figyelmeztet. Ez várható. Az új változatokat később ugyanígy, a Check for Updates kínálja fel.

### Használat telepítés nélkül

Töltsd le a [GuidedMonoProcessing.js](GuidedMonoProcessing.js) vagy a [GuidedOSCProcessing.js](GuidedOSCProcessing.js) fájlt (Download raw file), majd indítsd a **Script > Execute Script File** ponttal.

### Használat

Nyisd meg a lineáris mastert, legyen az az aktív kép, és indítsd el a scriptet. A nyelvet az ablak jobb felső sarkában válthatod (**HU / EN**), a script megjegyzi a választásodat. A végén mentsd el a kész képet, mert a script nem menti.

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

### Mindkét scripthez

Bármikor visszaléphetsz, és a nyújtáson kívül bármelyik lépést kihagyhatod. A képeket görgővel nagyíthatod, húzással mozgathatod, és mindegyik együtt mozog.

Az élesítés és a zajszűrés változatai egy kivágaton készülnek, a kiválasztott a teljes képen fut le. Az értékeket mindkét fájl elején, a BEÁLLÍTÁSOK résznél írhatod át.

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

Two PixInsight scripts that guide you step by step through processing an image:

- **Guided Mono Processing**: for mono images (H-alpha, OIII, SII, luminance or any other filter)
- **Guided OSC Processing**: for one-shot-color (OSC) images, broadband or dual-band

At each step it shows 2–5 variants side by side, marks the one it recommends and explains why. You choose, and the script moves on.

> **Test version.** On real data, the mono script has so far been tried on an H-alpha image of Sh2-114 (10" f/4.7 Newtonian, ASI1600MM) and the OSC script on three nebula images, including IC 1795 and M42. The scripts never modify your original image.

### Requirements

- PixInsight 1.9.4 or newer
- BlurXTerminator, NoiseXTerminator and StarXTerminator
- a linear (unstretched) master: mono, or debayered color for the OSC script
- for SPCC in the OSC script, an astrometric solution (ImageSolver) and an installed Gaia DR3/SP database. Without them it falls back to a simpler color calibration.

### Installing from PixInsight (recommended)

1. Open **Resources > Updates > Manage Repositories**.
2. Click **Add** and enter this address, including the trailing slash:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. Click **OK**, then run **Resources > Updates > Check for Updates**.
4. Apply the update and restart PixInsight.
5. Both scripts appear under **Script > Utilities > Guided Processing**.

The repository is unsigned, so PixInsight shows a warning before downloading. This is expected. Check for Updates will also offer later versions.

### Running without installing

Download [GuidedMonoProcessing.js](GuidedMonoProcessing.js) or [GuidedOSCProcessing.js](GuidedOSCProcessing.js) (Download raw file) and run it with **Script > Execute Script File**.

### Using it

Open the linear master, make it the active image and start the script. It starts in Hungarian: click **EN** in the top right corner of the window to switch to English. The script remembers your choice.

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

### Both scripts

You can go back at any time and skip any step except the stretch. Zoom with the mouse wheel and drag to pan; all variants move together. The sharpening and noise reduction variants are computed on a crop, and the one you choose is then applied to the full image.

### Reporting problems

Open an issue and include:

- your PixInsight version
- the red lines from the process console
- the "Your choices" list printed at the end of the console
- which script you used, the filter and the target

### Credits

Idea and testing: Catpool72. The code was written by Claude, an AI model.
