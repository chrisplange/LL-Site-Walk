LikeNew 1.4.1 as published before it was rebuilt from the shared code (chrisplange/likenew at 8e36a19):
its app.js, index.html, sw.js, manifest and pdf.js 3.11.174 (vendor/), unchanged. tests/upgrade-likenew.spec.js
installs it, saves surveys, then updates to the current build and checks nothing was lost. Its other files (icons,
fonts, logos, jsPDF, pdf-lib) are served from this repo: jsPDF, pdf-lib, fonts and logos are the same bytes;
the icons have since lost their grid, which doesn't matter to the test.
