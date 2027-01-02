#!/bin/bash
# Rebuilds the PixInsight update packages.
# Usage: tools/build_repository.sh            rebuild every script whose code changed
# An unchanged script keeps its package, so users are not offered a needless update.
set -e
cd "$(dirname "$0")/.."
DATE=$(date -u +%Y%m%d%H%M)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
PACKAGES=""
add() {   # name, title, description, [requirements], [menu]
   local NAME=$1 VERSION ZIP OLD SHA1
   VERSION=$(sed -n 's/^var HK_VERSION = "\(.*\)";.*/\1/p' $NAME.js)
   OLD=$(ls repository/*-$NAME.zip 2>/dev/null | tail -1 || true)
   if [ -n "$OLD" ] && unzip -p "$OLD" src/scripts/$NAME/$NAME.js | cmp -s - $NAME.js; then
      ZIP=$(basename "$OLD")
   else
      ZIP=$DATE-$NAME.zip
      rm -rf "$TMP/src"; mkdir -p "$TMP/src/scripts/$NAME"
      cp $NAME.js README.md "$TMP/src/scripts/$NAME/"
      rm -f repository/*-$NAME.zip
      ( cd "$TMP" && zip -qrX "$OLDPWD/repository/$ZIP" src )
   fi
   SHA1=$(sha1sum "repository/$ZIP" | cut -d' ' -f1)
   PACKAGES+="      <package fileName=\"$ZIP\" sha1=\"$SHA1\" type=\"script\" releaseDate=\"${ZIP%%-*}\">
         <title>$2 $VERSION</title>
         <description>
            <p>$3 The user interface is available in Hungarian and English.</p>
            <p>${4:-Requires BlurXTerminator, NoiseXTerminator and StarXTerminator.}</p>
            <p>After installation the script appears under Script &gt; Utilities${5- &gt; Guided Processing}.</p>
         </description>
      </package>
"
   echo "$ZIP $SHA1 v$VERSION"
}
add GuidedMonoProcessing "Guided Mono Processing" "Guided step-by-step processing of a linear mono image with side-by-side variants."
add GuidedOSCProcessing "Guided OSC Processing" "Guided step-by-step processing of a linear one-shot-color (OSC) image with side-by-side variants."
add GuidedLRGBProcessing "Guided LRGB Processing" "Guided step-by-step processing of linear mono LRGB masters with side-by-side variants."
add GuidedMultichannelProcessing "Guided Multichannel Processing" "Guided step-by-step processing of linear narrowband masters (H-alpha, SII, OIII), with optional RGB stars."
add GuidedStarRecombination "Guided Star Recombination" "Puts linear RGB stars back onto a finished starless image, with side-by-side variants."
add FITSKeywordsToText "FITS Keywords To Text" "Writes the FITS keywords of FITS and XISF files and open images to text files." "No additional modules are required." ""
add AstroImageCheck "Astro Image Check" "Measures an unprocessed master or a finished astrophoto and explains what is good, what needs attention and what to do." "No additional modules are required." ""
cat > repository/updates.xri <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<xri version="1.0">
   <description>
      <p>Guided Mono, OSC, LRGB and Multichannel Processing - PixInsight script repository by Catpool72.</p>
      <p>https://github.com/Catpool72/MonoKidolgozo</p>
   </description>
   <platform os="all" arch="noarch" version="1.9.4:1.9.9">
$PACKAGES   </platform>
</xri>
EOF
