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

// Titel van een blok als HTML:
// - het stuk tussen [ ] wordt een link naar site
// - "gerecht | bij | plek": het middelste woord krijgt ruimte aan beide kanten
function titelHtml(titel, site){
  function veilig(str){
    return String(str)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
  function metLink(str){
    return veilig(str).replace(/\[([^\]]+)\]/, function(_, naam){
      return site
        ? '<a class="plek" href="' + veilig(site) + '" target="_blank" rel="noopener">' + naam + '</a>'
        : naam;
    });
  }
  var delen = String(titel).split(" | ");
  if(delen.length !== 3) return metLink(titel);
  return '<span class="titel-delen">' + metLink(delen[0]) +
    ' <span class="bij">' + veilig(delen[1]) + '</span> ' +
    metLink(delen[2]) + '</span>';
}
