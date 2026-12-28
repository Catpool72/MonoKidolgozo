# Guided Mono Processing

**[Magyar](#magyar) | [English](#english)**

## Magyar

PixInsight script, amely lépésről lépésre végigvezet egy mono kép kidolgozásán. Minden lépésnél 2–4 változatot mutat egymás mellett, megjelöli, melyiket javasolja, és leírja, miért. Te választasz, a script megy tovább.

> **Tesztváltozat.** Valódi képen eddig csak egy H-alfa Sh2-114 felvételen próbáltuk (254/1200 Newton, ASI1600MM). Az eredeti képhez a script nem nyúl.

### Ami kell hozzá

- PixInsight 1.9.4 vagy újabb
- BlurXTerminator, NoiseXTerminator és StarXTerminator
- egy lineáris (még nem nyújtott) mono master: H-alfa, OIII, SII, luminancia vagy más szűrő

### Telepítés PixInsightból (ajánlott)

1. Nyisd meg a **Resources > Updates > Manage Repositories** ablakot.
2. Kattints az **Add** gombra, és add meg ezt a címet, a végén a perjellel együtt:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. **OK**, majd **Resources > Updates > Check for Updates**.
4. Fogadd el a frissítést, és indítsd újra a PixInsightot.
5. A script itt lesz: **Script > Utilities > GuidedMonoProcessing**.

A tároló nincs aláírva, ezért a PixInsight letöltés előtt figyelmeztet. Ez várható. Az új változatokat később ugyanígy, a Check for Updates kínálja fel.

### Használat telepítés nélkül

Töltsd le a [GuidedMonoProcessing.js](GuidedMonoProcessing.js) fájlt (Download raw file), majd indítsd a **Script > Execute Script File** ponttal.

### Használat

Nyisd meg a lineáris mastert, legyen az az aktív kép, és indítsd el a scriptet. A végén mentsd el a kész képet, mert a script nem menti.

### A lépések

| # | Lépés | PixInsight-folyamat |
|---|---|---|
| 1 | Szélek levágása | Crop |
| 2 | Élesítés | BlurXTerminator |
| 3 | Csillagok leválasztása | StarXTerminator, PixelMath |
| 4 | Háttér kiegyenlítése | GradientCorrection |
| 5 | Zajszűrés | NoiseXTerminator |
| 6 | Nyújtás | HistogramTransformation, szükség esetén CurvesTransformation |
| 7 | Fényes részek visszahúzása | HDRMultiscaleTransform |
| 8 | Helyi kontraszt | LocalHistogramEqualization |
| 9 | Végső kontraszt | CurvesTransformation |
| 10 | Utolsó zajszűrés | NoiseXTerminator |
| 11 | Csillagok visszatétele | HistogramTransformation, PixelMath |

Bármikor visszaléphetsz, és a nyújtáson kívül bármelyik lépést kihagyhatod. A képeket görgővel nagyíthatod, húzással mozgathatod, és mindegyik együtt mozog.

Az élesítés és a zajszűrés változatai egy kivágaton készülnek, a kiválasztott a teljes képen fut le. Az értékeket a fájl elején, a BEÁLLÍTÁSOK résznél írhatod át.

### Hibajelzés

Nyiss egy hibajegyet az Issues fülön, és írd meg:

- a PixInsight verzióját
- a konzol piros sorait
- a konzol végén lévő „A választásaid” listát
- milyen szűrővel és milyen témáról készült a kép

### Készítette

Ötlet, tesztelés: Catpool72. A kódot a Claude nevű MI írta.

---

## English

A PixInsight script that guides you step by step through processing a mono image. At each step it shows 2–4 variants side by side, marks the one it recommends and explains why. You choose, and the script moves on.

> **Test version.** So far it has been tried on one real image only, an H-alpha Sh2-114 (10" f/4.7 Newtonian, ASI1600MM). The script never modifies your original image.
>
> **The user interface is in Hungarian.** The step table below shows what each window does.

### Requirements

- PixInsight 1.9.4 or newer
- BlurXTerminator, NoiseXTerminator and StarXTerminator
- a linear (unstretched) mono master: H-alpha, OIII, SII, luminance or any other filter

### Installing from PixInsight (recommended)

1. Open **Resources > Updates > Manage Repositories**.
2. Click **Add** and enter this address, including the trailing slash:

   `https://raw.githubusercontent.com/Catpool72/MonoKidolgozo/main/repository/`

3. Click **OK**, then run **Resources > Updates > Check for Updates**.
4. Apply the update and restart PixInsight.
5. The script appears under **Script > Utilities > GuidedMonoProcessing**.

The repository is unsigned, so PixInsight shows a warning before downloading. This is expected. Check for Updates will also offer later versions.

### Running without installing

Download [GuidedMonoProcessing.js](GuidedMonoProcessing.js) (Download raw file) and run it with **Script > Execute Script File**.

### Using it

Open the linear master, make it the active image and start the script. Save the finished image at the end, because the script does not save it.

### Steps

| # | Window title | What it does | PixInsight process |
|---|---|---|---|
| 1 | Szélek levágása | Crop the edges | Crop |
| 2 | Élesítés | Sharpening | BlurXTerminator |
| 3 | Csillagok leválasztása | Star removal | StarXTerminator, PixelMath |
| 4 | Háttér kiegyenlítése | Gradient removal | GradientCorrection |
| 5 | Zajszűrés | Noise reduction | NoiseXTerminator |
| 6 | Nyújtás | Stretch | HistogramTransformation, CurvesTransformation if needed |
| 7 | Fényes részek visszahúzása | Highlight compression | HDRMultiscaleTransform |
| 8 | Helyi kontraszt | Local contrast | LocalHistogramEqualization |
| 9 | Végső kontraszt | Final contrast | CurvesTransformation |
| 10 | Utolsó zajszűrés | Final noise reduction | NoiseXTerminator |
| 11 | Csillagok visszatétele | Star recombination | HistogramTransformation, PixelMath |

**Buttons:** Ezt választom = choose this one, (javasolt) = recommended, Vissza az előző lépéshez = back, Lépés kihagyása = skip this step, Befejezés itt = finish here, Mégsem = cancel.

You can go back at any time and skip any step except the stretch. Zoom with the mouse wheel and drag to pan; all variants move together. The sharpening and noise reduction variants are computed on a crop, and the one you choose is then applied to the full image.

### Reporting problems

Open an issue and include:

- your PixInsight version
- the red lines from the process console
- the "A választásaid" (your choices) list printed at the end of the console
- the filter and the target

### Credits

Idea and testing: Catpool72. The code was written by Claude, an AI model.
