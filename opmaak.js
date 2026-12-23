// Opmaak van teksten met regeleindes (\n):
// - regels die met "- " beginnen springen in als lijstje
// - een witregel (\n\n) wordt een kleinere tussenruimte
function opmaakTekst(el, tekst){
  tekst = String(tekst);
  if(tekst.indexOf("\n") === -1){
    el.textContent = tekst;
    return;
  }
  el.textContent = "";
  var witregel = false;
  tekst.split("\n").forEach(function(regel){
    regel = regel.trim();
    if(!regel){ witregel = true; return; }
    var span = document.createElement("span");
    span.className = "regel" +
      (regel.indexOf("- ") === 0 ? " lijst" : "") +
      (witregel && el.childNodes.length ? " na-wit" : "");
    span.textContent = regel;
    el.appendChild(span);
    witregel = false;
  });
}
