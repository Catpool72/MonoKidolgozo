#!/bin/bash
# Rebuilds the PixInsight update package. Usage: tools/build_repository.sh [YYYYMMDDhhmm, UTC]
set -e
cd "$(dirname "$0")/.."
NAME=GuidedMonoProcessing
DATE=${1:-$(date -u +%Y%m%d%H%M)}
VERSION=$(sed -n 's/^var HK_VERSION = "\(.*\)";.*/\1/p' $NAME.js)
ZIP=$DATE-$NAME.zip
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/src/scripts/$NAME"
cp $NAME.js README.md "$TMP/src/scripts/$NAME/"
rm -f repository/*-$NAME.zip
( cd "$TMP" && zip -qrX "$OLDPWD/repository/$ZIP" src )
SHA1=$(sha1sum "repository/$ZIP" | cut -d' ' -f1)
cat > repository/updates.xri <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<xri version="1.0">
   <description>
      <p>Guided Mono Processing - PixInsight script repository by Catpool72.</p>
      <p>https://github.com/Catpool72/MonoKidolgozo</p>
   </description>
   <platform os="all" arch="noarch" version="1.9.4:1.9.9">
      <package fileName="$ZIP" sha1="$SHA1" type="script" releaseDate="$DATE">
         <title>Guided Mono Processing $VERSION</title>
         <description>
            <p>Guided step-by-step processing of a linear mono image with side-by-side variants. The user interface is available in Hungarian and English.</p>
            <p>Requires BlurXTerminator, NoiseXTerminator and StarXTerminator.</p>
            <p>After installation the script appears under Script &gt; Utilities &gt; $NAME.</p>
         </description>
      </package>
   </platform>
</xri>
EOF
echo "$ZIP $SHA1 v$VERSION"
