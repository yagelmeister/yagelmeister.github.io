/* Gedeelde filmstrip-slider voor alle fotopagina's.
   - Elke foto houdt zijn eigen verhouding (vaste hoogte, breedte volgt de foto).
   - Bij >1 foto rendert de pagina de reeks 3x achter elkaar; we schuiven eindeloos rond.
   - Auto-scroll als de slider in beeld is, hover-zones links/rechts, klik = naar volgende foto,
     swipe/sleep op touch. */
(function(){
  var SPEED_AUTO = 40;       // px per seconde
  var SPEED_USER = 220;      // px per seconde (hover-zones)
  var AUTO_DELAY = 700;      // ms wachten na in-beeld komen / mouseleave
  var SNAP_MS = 320;         // duur van klik-animatie
  var COPIES = 3;            // moet gelijk zijn aan het aantal kopieën dat de pagina rendert

  function easeOut(t){ return 1 - Math.pow(1 - t, 3); }

  // Video's spelen altijd door zodra ze klaar zijn: nooit pauzeren (ook niet bij hover,
  // op de pijltjes of buiten beeld). Wordt elk animatieframe aangeroepen, dus licht houden.
  // Speelt pas als de gedeelde download er is (data-ready), anders zou elke kopie
  // zelf het bestand gaan downloaden.
  function configureVideo(v, play){
    if(!play || !v.paused || v.dataset.ready !== "1") return;
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.loop = true;
    var p = v.play();
    if(p && typeof p.catch === "function") p.catch(function(){});
  }

  /* Elk videobestand wordt 1x gedownload (als blob) en gedeeld door alle kopieën in de
     filmstrip. Downloads starten direct na het laden van de pagina, in paginavolgorde,
     max. 3 tegelijk. Tot een video klaar is, toont hij zijn poster (eerste frame). */
  var videoBlobs = {};   // url -> Promise<objectURL | null>
  var videoQueue = [], videoActive = 0, VIDEO_PARALLEL = 3;

  function videoSrc(v){
    var s = v.querySelector("source");
    return (s && s.getAttribute("src")) || v.getAttribute("src");
  }

  function pumpVideoQueue(){
    while(videoActive < VIDEO_PARALLEL && videoQueue.length){
      (function(job){
        videoActive++;
        fetch(job.url).then(function(r){
          if(!r.ok) throw new Error(r.status);
          return r.blob();
        }).then(function(b){
          job.resolve(URL.createObjectURL(b));
        }).catch(function(){
          job.resolve(null); // fallback: video laadt zijn eigen bron
        }).then(function(){
          videoActive--;
          pumpVideoQueue();
        });
      })(videoQueue.shift());
    }
  }

  function sharedVideo(url){
    if(!videoBlobs[url]){
      videoBlobs[url] = new Promise(function(resolve){
        videoQueue.push({ url: url, resolve: resolve });
      });
      pumpVideoQueue();
    }
    return videoBlobs[url];
  }

  function prepareVideos(){
    document.querySelectorAll(".slider-track video").forEach(function(v){
      if(v.dataset.ready || v.dataset.pending) return;
      var url = videoSrc(v);
      if(!url) return;
      v.dataset.pending = "1";
      sharedVideo(url).then(function(blobUrl){
        if(blobUrl){
          v.src = blobUrl;          // src-attribuut gaat voor <source>
        }else{
          v.preload = "auto";
        }
        v.dataset.ready = "1";
        configureVideo(v, true);
      });
    });
  }

  // laad alle foto's van een slider zodra hij in de buurt van het scherm komt
  var nearIO = ("IntersectionObserver" in window) ? new IntersectionObserver(function(entries){
    entries.forEach(function(entry){
      if(!entry.isIntersecting) return;
      entry.target.querySelectorAll("img[loading='lazy']").forEach(function(img){
        img.loading = "eager";
      });
      nearIO.unobserve(entry.target);
    });
  }, { rootMargin: "800px 0px" }) : null;

  var viewIO = ("IntersectionObserver" in window) ? new IntersectionObserver(function(entries){
    entries.forEach(function(entry){
      var api = entry.target.__sliderApi;
      if(!api) return;
      // auto-scroll pas als hij grotendeels in beeld is; video's spelen zodra er iets van zichtbaar is
      api.setInView(entry.isIntersecting && entry.intersectionRatio >= 0.6, entry.isIntersecting);
    });
  }, { threshold: [0, 0.01, 0.6, 1] }) : null;

  // galerij met alleen staande foto's/video's krijgt een hoger frame (.tall)
  function updateTall(frame, track){
    var media = Array.from(track.querySelectorAll("img, video"));
    if(!media.length) return;
    var allKnown = true, allPortrait = true;
    media.forEach(function(m){
      var w = m.naturalWidth || m.videoWidth || 0;
      var h = m.naturalHeight || m.videoHeight || 0;
      if(!w || !h){ allKnown = false; return; }
      if(h <= w) allPortrait = false;
    });
    if(!allPortrait){ frame.classList.remove("tall"); return; }
    if(allKnown) frame.classList.add("tall");
  }

  function wire(slider){
    var frame = slider.querySelector(".slider-frame");
    var track = slider.querySelector(".slider-track");
    if(!frame || !track || frame.__sliderApi) return;

    var items = Array.from(track.children);
    var looping = items.length > 1 && items.length % COPIES === 0;
    var count = looping ? items.length / COPIES : items.length;

    if(nearIO) nearIO.observe(frame); else frame.querySelectorAll("img").forEach(function(i){ i.loading = "eager"; });

    if(!looping){
      track.classList.add("single");
      var onSize = function(){ updateTall(frame, track); };
      track.querySelectorAll("img").forEach(function(img){
        if(img.complete) onSize(); else img.addEventListener("load", onSize, { once: true });
      });
      track.querySelectorAll("video").forEach(function(v){
        v.addEventListener("loadedmetadata", onSize, { once: true });
      });
      frame.__sliderApi = { setInView: function(v, vis){
        var show = (vis === undefined) ? v : vis;
        frame.querySelectorAll("video").forEach(function(el){ configureVideo(el, show); });
      }, sync: function(){} };
      if(viewIO) viewIO.observe(frame);
      return;
    }

    var leftZone  = slider.querySelector(".slider-hover.left");
    var rightZone = slider.querySelector(".slider-hover.right");

    var offset = 0, setW = 0, frameW = 0;
    var dir = 0, isAuto = false, raf = null, lastT = 0;
    var tween = null;
    var hovering = false, inView = false, visible = false, dragging = false;
    var autoTimer = null;

    // elke slide expliciet in px: hoogte = frame, breedte = hoogte x eigen verhouding van de foto.
    // (iOS Safari rekent anders bij height:100% in flex-items en knijpt foto's dan smal/verticaal)
    function sizeItems(){
      var h = frame.clientHeight;
      if(!h) return;
      track.style.height = h + "px";
      items.forEach(function(el){
        var m = el.matches("img, video") ? el : el.querySelector("img, video");
        if(!m) return;
        var w = m.naturalWidth || m.videoWidth || 0;
        var mh = m.naturalHeight || m.videoHeight || 0;
        if(!w || !mh) return;
        var px = (h * w / mh).toFixed(2) + "px";
        if(el.style.width !== px){ el.style.width = px; el.style.minWidth = "0"; }
        if(m !== el){ m.style.width = "100%"; }
        m.style.height = h + "px";
      });
    }

    function measure(){
      updateTall(frame, track);
      sizeItems();
      frameW = frame.clientWidth;
      var a = items[0], b = items[count];
      setW = (a && b) ? (b.getBoundingClientRect().left - a.getBoundingClientRect().left) : 0; // subpixel-exact
      wrap();
      apply();
    }

    function wrap(){
      if(setW <= 0) return;
      while(offset >= setW) offset -= setW;
      while(offset < 0) offset += setW;
    }

    function apply(){
      track.style.transform = "translateX(" + (-offset) + "px)";
      syncVideos();
    }

    function syncVideos(){
      var vids = track.querySelectorAll("video");
      if(!vids.length) return;
      vids.forEach(function(v){
        var host = v.closest(".slider-track > *") || v;
        var l = host.offsetLeft - offset, r = l + host.offsetWidth;
        configureVideo(v, visible && r > 0 && l < frameW);
      });
    }

    function loop(t){
      if(!lastT) lastT = t;
      var dt = Math.min(0.05, (t - lastT) / 1000);
      lastT = t;

      if(tween){
        var k = Math.min(1, (t - tween.t0) / SNAP_MS);
        offset = tween.from + (tween.to - tween.from) * easeOut(k);
        if(k >= 1){ tween = null; wrap(); }
        apply();
      }else if(dir !== 0){
        offset += dir * (isAuto ? SPEED_AUTO : SPEED_USER) * dt;
        wrap();
        apply();
      }

      if(tween || dir !== 0){
        raf = requestAnimationFrame(loop);
      }else{
        raf = null; lastT = 0;
      }
    }

    function kick(){
      if(!raf){ lastT = 0; raf = requestAnimationFrame(loop); }
    }

    function move(newDir, auto){
      tween = null;
      isAuto = !!auto;
      dir = newDir;
      kick();
    }

    function stopMove(){ dir = 0; }

    function clearAuto(){
      if(autoTimer){ clearTimeout(autoTimer); autoTimer = null; }
      if(isAuto){ stopMove(); isAuto = false; }
    }

    function scheduleAuto(){
      clearTimeout(autoTimer);
      autoTimer = null;
      if(!inView || hovering || dragging) return;
      if(window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      autoTimer = setTimeout(function(){
        if(inView && !hovering && !dragging) move(1, true);
      }, AUTO_DELAY);
    }

    // naar de volgende/vorige foto-rand schuiven
    function snap(step){
      clearAuto();
      stopMove();
      measure();
      var base = items[0].getBoundingClientRect().left;
      var edges = items.map(function(el){ return el.getBoundingClientRect().left - base; });
      var target = null, i;
      if(step > 0){
        for(i = 0; i < edges.length; i++){ if(edges[i] > offset + 2){ target = edges[i]; break; } }
      }else{
        if(offset < 2) offset += setW;   // spring naar de middelste kopie, zelfde beeld
        for(i = edges.length - 1; i >= 0; i--){ if(edges[i] < offset - 2){ target = edges[i]; break; } }
      }
      if(target === null) return;
      tween = { from: offset, to: target, t0: performance.now() };
      kick();
      scheduleAuto();
    }

    // hover-zones (desktop)
    if(leftZone && rightZone){
      leftZone.addEventListener("mouseenter", function(){ hovering = true; clearAuto(); move(-1, false); });
      rightZone.addEventListener("mouseenter", function(){ hovering = true; clearAuto(); move(1, false); });
      [leftZone, rightZone].forEach(function(z){
        z.addEventListener("mouseleave", function(){ stopMove(); });
      });
      leftZone.addEventListener("click", function(e){ e.preventDefault(); snap(-1); });
      rightZone.addEventListener("click", function(e){ e.preventDefault(); snap(1); });
    }
    frame.addEventListener("mouseenter", function(){ hovering = true; clearAuto(); });
    frame.addEventListener("mouseleave", function(){ hovering = false; stopMove(); scheduleAuto(); });

    // swipe / sleep met vinger
    var startX = 0, startOffset = 0, startY = 0, decided = false;
    frame.addEventListener("pointerdown", function(e){
      if(e.pointerType === "mouse") return;
      dragging = true; decided = false;
      startX = e.clientX; startY = e.clientY; startOffset = offset;
      clearAuto(); stopMove(); tween = null;
    });
    frame.addEventListener("pointermove", function(e){
      if(!dragging) return;
      var dx = e.clientX - startX, dy = e.clientY - startY;
      if(!decided){
        if(Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        decided = true;
        if(Math.abs(dy) > Math.abs(dx)){ dragging = false; scheduleAuto(); return; }
      }
      offset = startOffset - dx;
      wrap();
      apply();
    });
    function endDrag(){
      if(!dragging) return;
      dragging = false;
      scheduleAuto();
    }
    frame.addEventListener("pointerup", endDrag);
    frame.addEventListener("pointercancel", endDrag);

    // breedtes veranderen zodra foto's binnenkomen
    track.querySelectorAll("img").forEach(function(img){
      if(!img.complete) img.addEventListener("load", measure, { once: true });
    });
    track.querySelectorAll("video").forEach(function(v){
      v.addEventListener("loadedmetadata", measure, { once: true });
    });
    window.addEventListener("resize", measure);
    // track verandert van maat (foto geladen, frame hoger door .tall, ...) -> looplengte opnieuw meten
    if("ResizeObserver" in window){
      var ro = new ResizeObserver(function(){ measure(); });
      ro.observe(track);
      ro.observe(frame);
    }

    frame.__sliderApi = {
      setInView: function(v, vis){
        inView = v;
        visible = (vis === undefined) ? v : vis;
        if(!v){ clearAuto(); stopMove(); }
        else scheduleAuto();
        syncVideos();
      },
      sync: syncVideos
    };

    measure();
    if(viewIO) viewIO.observe(frame); else frame.__sliderApi.setInView(true);
  }

  window.wireSliders = function(){
    document.querySelectorAll(".slider").forEach(wire);
    prepareVideos();
  };

  // compat: pagina's roepen dit nog aan na het renderen
  window.kickVideos = function(){
    document.querySelectorAll(".slider-frame").forEach(function(f){
      if(f.__sliderApi) f.__sliderApi.sync();
    });
  };
})();
