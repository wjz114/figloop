#!/bin/sh
# Double-click on macOS to set up (first time, or after an update), start FigLoop and open it in the browser.
here="$(cd "$(dirname "$0")" && pwd)"
sh "$here/figboard" setup && exec sh "$here/figboard" serve --open
