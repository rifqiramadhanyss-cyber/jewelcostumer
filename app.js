// ============================================================================
// JEWEL STORE — Customer App Logic (ES6+ Modular)
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { APP_CONFIG, isSupabaseConfigured } from "./config.js";

const useSupabase = isSupabaseConfigured();
const supabase = useSupabase
  ? createClient(APP_CONFIG.SUPABASE_URL, APP_CONFIG.SUPABASE_ANON_KEY)
  : null;

const APP_VIEW_ORDER = ["home", "explore", "favorites", "orders", "profile"];
let activeViewName = "home";

// App State
const state = {
  user: null,
  profile: null,
  products: [],
  banners: [],
  favorites: new Set(),
  orders: [],
  notifications: [],
  storeSettings: {
    store_name: "JEWEL STORE",
    whatsapp_number: APP_CONFIG.DEFAULT_WHATSAPP,
    service_info: "Layanan Aktif 09:00 - 23:00 WIB • Garansi Anti Hackback 100%",
    store_description: "Marketplace akun Mobile Legends: Bang Bang terpercaya dengan verifikasi ketat dan transaksi aman.",
    admin_fee: 2500,
  },
  exploreCategory: "Semua Akun",
  exploreSearch: "",
  exploreSort: "newest",
  explorePage: 1,
};

let ordersLoading = false;
let orderPollingTimer = null;
let orderPollingStartedAt = 0;

// ==================== HELPERS ====================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function formatRupiah(num) {
  return "Rp " + Number(num || 0).toLocaleString("id-ID");
}

function getWhatsAppNumber(value) {
  const digits = String(value || APP_CONFIG.DEFAULT_WHATSAPP || "")
    .replace(/\D/g, "");
  if (!digits) return "";
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
}

function getEmailVerificationUrl() {
  const configuredUrl = APP_CONFIG.EMAIL_VERIFICATION_URL.trim();
  if (configuredUrl) return new URL(configuredUrl).href;

  if (window.Capacitor?.isNativePlatform?.()) {
    throw new Error(
      "Alamat HTTPS halaman verifikasi belum diatur. Hubungi admin atau coba lagi setelah aplikasi diperbarui."
    );
  }

  return new URL("./verify-email.html", window.location.href).href;
}

function showToast(msg) {
  const container = $("#toast-container");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function debounce(fn, delay = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function openModal(id) {
  $(`#${id}`).classList.remove("hidden");
  lucide.createIcons();
}

function closeModal(id) {
  $(`#${id}`).classList.add("hidden");
}

function confirmAction(title, message) {
  return new Promise((resolve) => {
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    openModal("confirm-dialog");
    const onOk = () => { cleanup(); resolve(true); };
    const onCancel = () => { cleanup(); resolve(false); };
    function cleanup() {
      closeModal("confirm-dialog");
      $("#confirm-ok").removeEventListener("click", onOk);
      $("#confirm-cancel").removeEventListener("click", onCancel);
    }
    $("#confirm-ok").addEventListener("click", onOk);
    $("#confirm-cancel").addEventListener("click", onCancel);
  });
}

// ==================== INITIALIZATION ====================
async function initApp() {
  lucide.createIcons();
  bindEvents();

  setTimeout(async () => {
    $("#splash-screen").classList.add("fade-out");
    if (!useSupabase) {
      const banner = $("#demo-mode-banner");
      banner.classList.remove("hidden");
      banner.innerHTML = `<i data-lucide="alert-triangle"></i><span>Supabase belum dikonfigurasi. Isi <code>SUPABASE_URL</code> dan <code>SUPABASE_ANON_KEY</code> di <code>customer-app/config.js</code>.</span>`;
      $("#auth-screen").classList.remove("hidden");
      lucide.createIcons();
      return;
    }

    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      await handleAuthenticated(session.user);
    } else {
      $("#auth-screen").classList.remove("hidden");
    }
  }, 1100);
}

async function handleAuthenticated(user) {
  state.user = user;
  $("#auth-screen").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");

  await Promise.all([
    loadProfile(),
    loadStoreSettings(),
    loadBanners(),
    loadProducts(),
    loadFavorites(),
    loadOrders(),
    loadNotifications(),
  ]);

  renderHome();
  renderExplore();
  renderFavorites();
  renderOrders();
  startOrderPolling();
  lucide.createIcons();
}

// ==================== DATA LOADERS ====================
async function loadProfile() {
  if (!useSupabase) return;
  const { data } = await supabase.from("profiles").select("*").eq("id", state.user.id).single();
  if (data) state.profile = data;
  $("#profile-name-display").textContent = state.profile?.full_name || "Player";
  $("#profile-email-display").textContent = state.profile?.email || state.user.email;
  renderAdminPairingPanel();
}

async function loadStoreSettings() {
  if (!useSupabase) return;
  const { data } = await supabase.from("admin_settings").select("*").limit(1).single();
  if (data) state.storeSettings = data;
  $("#store-info-name").textContent = state.storeSettings.store_name;
  $("#store-info-service").textContent = state.storeSettings.service_info;
  $("#store-info-desc").textContent = state.storeSettings.store_description;
  renderAdminPairingPanel();
}

function renderAdminPairingPanel() {
  const panel = $("#admin-whatsapp-pairing");
  if (!panel) return;

  const isActiveAdmin =
    state.profile?.role === "admin" && state.profile.is_active === true;
  panel.classList.toggle("hidden", !isActiveAdmin);

  if (isActiveAdmin) {
    $("#admin-whatsapp-pairing-phone").value =
      state.storeSettings.whatsapp_bot_number || "";
  }
}

async function loadBanners() {
  if (!useSupabase) return;
  const { data } = await supabase
    .from("banners")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  state.banners = data || [];
}

async function loadProducts() {
  if (!useSupabase) {
    state.products = [];
    return;
  }
  const { data, error } = await supabase
    .from("products")
    .select("id, title, category, rank_tier, price, original_price, skin_count, hero_count, account_level, server_region, description, stock, is_featured, created_at, product_images(image_url, is_primary, sort_order)")
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  if (error) {
    showToast("Gagal memuat produk: " + error.message);
    state.products = [];
    return;
  }

  state.products = (data || []).map((product) => {
    const images = [...(product.product_images || [])]
      .sort((a, b) => a.sort_order - b.sort_order);
    return {
      ...product,
      product_images: images,
      image_url:
        images.find((image) => image.is_primary)?.image_url ||
        images[0]?.image_url ||
        "https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=900&q=80",
    };
  });
}

async function loadFavorites() {
  if (!useSupabase) return;
  const { data } = await supabase.from("favorites").select("product_id").eq("user_id", state.user.id);
  state.favorites = new Set((data || []).map((f) => f.product_id));
  $("#fav-count-badge").textContent = state.favorites.size;
}

async function loadOrders({ quiet = false } = {}) {
  if (!useSupabase || !state.user || ordersLoading) return;
  ordersLoading = true;

  try {
    const { data, error } = await supabase
      .from("orders")
      .select("*, order_items(product_title, unit_price), payments(checkout_url, status, expires_at, raw_webhook_payload)")
      .eq("user_id", state.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Load orders:", error);
      if (!quiet) showToast("Gagal memuat status pesanan.");
      return;
    }

    const previousOrders = new Map(state.orders.map((order) => [order.id, order]));
    state.orders = await Promise.all((data || []).map(async (order) => {
      if (order.payment_status !== "paid") return order;

      const previousOrder = previousOrders.get(order.id);
      if (previousOrder?.deliveryNotes) {
        return { ...order, deliveryNotes: previousOrder.deliveryNotes };
      }

      const { data: delivery, error: deliveryError } = await supabase.rpc(
        "get_order_delivery_info",
        { p_order_id: order.id }
      );

      if (deliveryError) {
        console.error("Load account delivery:", deliveryError);
        return { ...order, deliveryError: true };
      }

      return {
        ...order,
        deliveryNotes: (delivery || [])
          .map((item) => item.delivery_notes)
          .filter(Boolean)
          .join("\n\n"),
      };
    }));
  } finally {
    ordersLoading = false;
  }
}

function startOrderPolling(restart = false) {
  const needsPolling = () => state.orders.some(
    (order) =>
      order.payment_status === "pending" ||
      (order.payment_status === "paid" && order.deliveryError)
  );

  if (restart && orderPollingTimer) {
    clearInterval(orderPollingTimer);
    orderPollingTimer = null;
  }

  if (
    orderPollingTimer ||
    !needsPolling()
  ) {
    return;
  }

  if (!orderPollingStartedAt || restart) {
    orderPollingStartedAt = Date.now();
  }

  orderPollingTimer = setInterval(async () => {
    if (Date.now() - orderPollingStartedAt >= 35 * 60 * 1000) {
      clearInterval(orderPollingTimer);
      orderPollingTimer = null;
      orderPollingStartedAt = 0;
      return;
    }

    if (document.visibilityState !== "visible") return;

    await loadOrders({ quiet: true });
    renderOrders();

    if (!needsPolling()) {
      clearInterval(orderPollingTimer);
      orderPollingTimer = null;
      orderPollingStartedAt = 0;
    }
  }, 10000);
}

async function loadNotifications() {
  if (!useSupabase) return;
  const { data } = await supabase
    .from("notifications")
    .select("*")
    .eq("user_id", state.user.id)
    .order("created_at", { ascending: false })
    .limit(20);
  state.notifications = data || [];
  const unread = state.notifications.some((n) => !n.is_read);
  $("#notif-badge").classList.toggle("hidden", !unread);
}

// ==================== RENDERERS ====================
function createProductCard(p) {
  const card = document.createElement("div");
  card.className = "product-card";
  const isUnavailable = Number(p.stock || 0) < 1;
  card.innerHTML = `
    <div class="product-thumb">
      <img src="${p.image_url}" alt="${p.title}" loading="lazy" />
      <span class="rank-badge">${p.rank_tier}</span>
      ${isUnavailable ? '<div class="sold-overlay">STATUS BELUM TERSEDIA</div>' : ""}
    </div>
    <div class="product-body">
      <div class="product-title">${p.title}</div>
      <div class="product-meta">
        <span>${p.skin_count} Skin</span> • <span>${p.hero_count} Hero</span>
      </div>
      <div class="product-price">${formatRupiah(p.price)}</div>
    </div>
  `;
  card.addEventListener("click", () => openProductDetail(p));
  return card;
}

function renderHome() {
  // Banners
  const carousel = $("#banner-carousel");
  carousel.innerHTML = "";
  state.banners.forEach((b) => {
    const slide = document.createElement("div");
    slide.className = "banner-slide";
    slide.innerHTML = `
      <img src="${b.image_url}" alt="${b.title}" />
      <div class="banner-overlay">
        <h4>${b.title}</h4>
        <p>${b.subtitle || ""}</p>
      </div>
    `;
    slide.addEventListener("click", () => {
      if (b.target_category) {
        state.exploreCategory = b.target_category;
        switchView("explore");
      }
    });
    carousel.appendChild(slide);
  });

  // Featured
  const featEl = $("#featured-products");
  featEl.innerHTML = "";
  const featured = state.products.filter((p) => p.is_featured);
  (featured.length ? featured : state.products.slice(0, 3)).forEach((p) => featEl.appendChild(createProductCard(p)));

  // Latest
  const latestEl = $("#latest-products");
  latestEl.innerHTML = "";
  state.products.slice(0, 4).forEach((p) => latestEl.appendChild(createProductCard(p)));

  // Recommended
  const recEl = $("#recommended-products");
  recEl.innerHTML = "";
  [...state.products].sort((a, b) => b.skin_count - a.skin_count).slice(0, 4).forEach((p) => recEl.appendChild(createProductCard(p)));
}

function renderExplore() {
  let list = [...state.products];
  if (state.exploreCategory !== "Semua Akun") {
    list = list.filter((p) => p.category === state.exploreCategory);
  }
  if (state.exploreSearch.trim()) {
    const q = state.exploreSearch.toLowerCase();
    list = list.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.rank_tier.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }

  if (state.exploreSort === "price_asc") list.sort((a, b) => a.price - b.price);
  else if (state.exploreSort === "price_desc") list.sort((a, b) => b.price - a.price);
  else if (state.exploreSort === "skin_desc") list.sort((a, b) => b.skin_count - a.skin_count);
  else if (state.exploreSort === "rank") list.sort((a, b) => a.category.localeCompare(b.category));

  const perPage = APP_CONFIG.ITEMS_PER_PAGE;
  const totalPages = Math.max(1, Math.ceil(list.length / perPage));
  if (state.explorePage > totalPages) state.explorePage = 1;
  const slice = list.slice((state.explorePage - 1) * perPage, state.explorePage * perPage);

  const grid = $("#explore-products");
  grid.innerHTML = "";
  if (!slice.length) {
    grid.innerHTML = `<div class="empty-state"><i data-lucide="search-x"></i><p>Akun tidak ditemukan</p></div>`;
  } else {
    slice.forEach((p) => grid.appendChild(createProductCard(p)));
  }

  // Pagination
  const pag = $("#explore-pagination");
  pag.innerHTML = "";
  if (totalPages > 1) {
    for (let i = 1; i <= totalPages; i++) {
      const btn = document.createElement("button");
      btn.className = `btn btn-sm ${i === state.explorePage ? "btn-primary" : "btn-outline"}`;
      btn.textContent = i;
      btn.addEventListener("click", () => {
        state.explorePage = i;
        renderExplore();
      });
      pag.appendChild(btn);
    }
  }
  lucide.createIcons();
}

function renderFavorites() {
  const grid = $("#favorites-list");
  grid.innerHTML = "";
  const favProducts = state.products.filter((p) => state.favorites.has(p.id));
  $("#fav-count-badge").textContent = favProducts.length;
  if (!favProducts.length) {
    grid.innerHTML = `<div class="empty-state"><i data-lucide="heart-off"></i><p>Belum ada akun favorit</p></div>`;
  } else {
    favProducts.forEach((p) => grid.appendChild(createProductCard(p)));
  }
  lucide.createIcons();
}

function renderOrders() {
  const listEl = $("#orders-list");
  listEl.innerHTML = "";
  if (!state.orders.length) {
    listEl.innerHTML = `<div class="empty-state"><i data-lucide="receipt"></i><p>Belum ada riwayat pesanan</p></div>`;
    lucide.createIcons();
    return;
  }
  state.orders.forEach((o) => {
    const card = document.createElement("div");
    card.className = "order-card glass-card";
    const title = o.order_items?.[0]?.product_title || o.product_title || "Akun MLBB";
    const dateStr = new Date(o.created_at).toLocaleString("id-ID");

    const top = document.createElement("div");
    top.className = "order-top";
    const orderNumber = document.createElement("span");
    orderNumber.className = "order-num";
    orderNumber.textContent = o.order_number || "";
    const paymentStatus = document.createElement("span");
    paymentStatus.className = `status-badge status-${o.payment_status}`;
    paymentStatus.textContent = o.payment_status === "pending"
      ? "Menunggu konfirmasi"
      : o.payment_status === "paid"
        ? "Pembayaran diterima"
        : o.payment_status || "pending";
    top.append(orderNumber, paymentStatus);
    card.appendChild(top);

    const productTitle = document.createElement("div");
    productTitle.style.cssText = "font-size:14px;font-weight:600;margin-bottom:4px;";
    productTitle.textContent = title;
    card.appendChild(productTitle);

    const orderDetails = document.createElement("div");
    orderDetails.style.cssText =
      "font-size:12px;color:var(--text-sec);display:flex;justify-content:space-between;";
    const methodAndDate = document.createElement("span");
    methodAndDate.textContent = `${o.payment_method || ""} • ${dateStr}`;
    const total = document.createElement("strong");
    total.style.color = "var(--purple)";
    total.textContent = formatRupiah(o.total_amount);
    orderDetails.append(methodAndDate, total);
    card.appendChild(orderDetails);

    const orderStatus = document.createElement("div");
    orderStatus.style.cssText = "font-size:11px;color:var(--text-sec);margin-top:6px;";
    orderStatus.textContent = `Status Pesanan: ${o.order_status || ""}`;
    card.appendChild(orderStatus);

    if (o.payment_status === "pending") {
      const destination = getPaymentDestination(
        o.payment_method,
        o.payments?.[0]
      );
      const paymentBox = document.createElement("div");
      paymentBox.className = "spec-box";
      paymentBox.style.marginTop = "10px";

      const destinationLabel = document.createElement("strong");
      destinationLabel.textContent = `Transfer ${destination.label}`;
      paymentBox.appendChild(destinationLabel);

      if (destination.image && destination.value) {
        const qrImage = document.createElement("img");
        qrImage.src = destination.value;
        qrImage.alt = "QRIS tujuan pembayaran";
        qrImage.style.cssText = "display:block;width:min(100%,280px);margin:12px auto;border-radius:12px;";
        paymentBox.appendChild(qrImage);
      } else {
        const destinationValue = document.createElement("div");
        destinationValue.style.marginTop = "8px";
        destinationValue.textContent = destination.value || "Detail pembayaran belum diatur.";
        paymentBox.appendChild(destinationValue);
      }

      const accountName = document.createElement("div");
      accountName.style.marginTop = "4px";
      accountName.textContent = `a.n. ${destination.accountName || "-"}`;
      paymentBox.appendChild(accountName);

      const transferAmount = document.createElement("strong");
      transferAmount.style.cssText = "display:block;margin-top:8px;color:var(--purple);";
      transferAmount.textContent = `Transfer tepat: ${formatRupiah(o.total_amount)}`;
      paymentBox.appendChild(transferAmount);
      card.appendChild(paymentBox);

      const botNumber = getWhatsAppNumber(
        state.storeSettings.whatsapp_bot_number
      );
      if (botNumber) {
        const proofInstructions = document.createElement("p");
        proofInstructions.style.cssText = "font-size:12px;color:var(--text-sec);margin-top:10px;";
        proofInstructions.textContent =
          "Kirim foto/screenshot bukti pembayaran melalui WhatsApp. Pastikan nomor pesanan terlampir.";
        card.appendChild(proofInstructions);

        const proofLink = document.createElement("a");
        proofLink.className = "btn btn-primary";
        proofLink.style.marginTop = "8px";
        proofLink.href =
          `https://wa.me/${botNumber}?text=${encodeURIComponent(`BUKTI ${o.order_number}`)}`;
        proofLink.target = "_blank";
        proofLink.rel = "noopener noreferrer";
        proofLink.textContent = "Kirim Bukti ke Bot WhatsApp";
        card.appendChild(proofLink);
      }
    }

    if (o.payment_status === "paid") {
      const deliveryBox = document.createElement("div");
      deliveryBox.className = "spec-box";
      deliveryBox.style.marginTop = "10px";

      const deliveryTitle = document.createElement("strong");
      deliveryTitle.textContent = "Data Akun";
      deliveryBox.appendChild(deliveryTitle);

      if (o.deliveryNotes) {
        const deliveryNotes = document.createElement("pre");
        deliveryNotes.style.cssText =
          "white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;font:inherit;";
        deliveryNotes.textContent = o.deliveryNotes;
        deliveryBox.appendChild(deliveryNotes);
      } else {
        const deliveryMessage = document.createElement("div");
        deliveryMessage.style.marginTop = "8px";
        deliveryMessage.textContent = o.deliveryError
          ? "Pembayaran terverifikasi, tetapi data akun belum dapat dimuat. Hubungi admin."
          : "Pembayaran terverifikasi, data akun belum tersedia. Hubungi admin.";
        deliveryBox.appendChild(deliveryMessage);
      }

      card.appendChild(deliveryBox);
    }

    const whatsappNumber = getWhatsAppNumber(
      state.storeSettings.whatsapp_number
    );
    if (whatsappNumber) {
      const supportLink = document.createElement("a");
      const supportMessage =
        `Halo Admin JEWEL STORE, saya butuh bantuan untuk pesanan ${o.order_number}.`;
      supportLink.className = "btn btn-outline";
      supportLink.style.marginTop = "10px";
      supportLink.href =
        `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(supportMessage)}`;
      supportLink.target = "_blank";
      supportLink.rel = "noopener noreferrer";
      supportLink.textContent = `Hubungi Admin WhatsApp (${whatsappNumber})`;
      card.appendChild(supportLink);
    }

    listEl.appendChild(card);
  });
}

// ==================== PRODUCT DETAIL & FAVORITE ====================
function openProductDetail(p) {
  const isFav = state.favorites.has(p.id);
  const body = $("#product-modal-body");
  const productImages = p.product_images?.length
    ? p.product_images
    : [{ image_url: p.image_url }];
  const gallery = `
    <div class="detail-gallery">
      <div class="detail-image-gallery" aria-label="Foto akun, geser ke samping untuk melihat lainnya">
        ${productImages.map((image, index) => `
          <img
            src="${image.image_url}"
            alt="${p.title} - foto ${index + 1}"
            class="detail-img"
            loading="lazy"
          />
        `).join("")}
      </div>
      ${productImages.length > 1
        ? `
          <div class="gallery-pagination" role="group" aria-label="Pilih foto akun">
            ${productImages.map((_, index) => `
              <button
                type="button"
                class="gallery-dot"
                data-gallery-index="${index}"
                aria-label="Lihat foto ${index + 1} dari ${productImages.length}"
                aria-pressed="${index === 0}"
              ></button>
            `).join("")}
          </div>
          <p class="gallery-hint">Geser foto ke samping untuk melihat semua gambar akun</p>
        `
        : ""}
    </div>
  `;
  body.innerHTML = `
    ${gallery}
    <div>
      <span class="rank-badge" style="position:static;display:inline-block;margin-bottom:8px;">${p.rank_tier}</span>
      <h2 style="font-size:18px;font-weight:800;">${p.title}</h2>
      <div style="font-size:20px;font-weight:800;color:var(--purple);margin-top:6px;">${formatRupiah(p.price)}</div>
    </div>
    <div class="spec-grid">
      <div class="spec-box"><span>Jumlah Skin</span><strong>${p.skin_count} Skin</strong></div>
      <div class="spec-box"><span>Jumlah Hero</span><strong>${p.hero_count} Hero</strong></div>
      <div class="spec-box"><span>Level Akun</span><strong>Lv. ${p.account_level}</strong></div>
      <div class="spec-box"><span>Server</span><strong>${p.server_region}</strong></div>
    </div>
    <div style="font-size:13px;color:var(--text-sec);">${p.description}</div>
    <div style="font-size:12px;color:#93c5fd;background:rgba(54,168,255,0.1);padding:10px;border-radius:10px;">
      <i data-lucide="shield-check" class="inline-icon"></i>
      Data login akun hanya diserahkan setelah pembayaran terverifikasi server-side.
    </div>
    <div style="display:flex;gap:10px;">
      <button id="btn-toggle-fav" class="btn btn-outline" style="flex:1;">
        <i data-lucide="heart"></i> ${isFav ? "Hapus Favorit" : "Favorit"}
      </button>
      <button id="btn-buy-now" class="btn btn-primary" style="flex:2;" ${p.stock < 1 ? "disabled" : ""}>
        <i data-lucide="shopping-bag"></i> ${p.stock < 1 ? "Stok Habis" : "Beli Sekarang"}
      </button>
    </div>
  `;
  const galleryElement = body.querySelector(".detail-image-gallery");
  const galleryImages = [...body.querySelectorAll(".detail-img")];
  const galleryDots = [...body.querySelectorAll(".gallery-dot")];
  if (galleryElement && galleryDots.length) {
    const updateGalleryDots = () => {
      const galleryCenter =
        galleryElement.getBoundingClientRect().left + galleryElement.clientWidth / 2;
      let activeIndex = 0;
      let nearestDistance = Infinity;

      galleryImages.forEach((image, index) => {
        const imageRect = image.getBoundingClientRect();
        const imageCenter = imageRect.left + imageRect.width / 2;
        const distance = Math.abs(imageCenter - galleryCenter);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          activeIndex = index;
        }
      });

      galleryDots.forEach((dot, index) => {
        dot.setAttribute("aria-pressed", String(index === activeIndex));
      });
    };

    galleryElement.addEventListener("scroll", updateGalleryDots, { passive: true });
    galleryDots.forEach((dot) => {
      dot.addEventListener("click", () => {
        const image = galleryImages[Number(dot.dataset.galleryIndex)];
        if (!image) return;
        const galleryRect = galleryElement.getBoundingClientRect();
        const imageRect = image.getBoundingClientRect();
        galleryElement.scrollTo({
          left: galleryElement.scrollLeft + imageRect.left - galleryRect.left,
          behavior: "smooth",
        });
      });
    });
    updateGalleryDots();
  }
  openModal("product-modal");

  $("#btn-toggle-fav").addEventListener("click", () => toggleFavorite(p.id));
  $("#btn-buy-now").addEventListener("click", () => {
    closeModal("product-modal");
    openCheckout(p);
  });
}

async function toggleFavorite(productId) {
  if (!useSupabase) return showToast("Supabase belum dikonfigurasi");
  const exists = state.favorites.has(productId);
  if (exists) {
    state.favorites.delete(productId);
    await supabase.from("favorites").delete().eq("user_id", state.user.id).eq("product_id", productId);
    showToast("Dihapus dari favorit");
  } else {
    state.favorites.add(productId);
    await supabase.from("favorites").insert({ user_id: state.user.id, product_id: productId });
    showToast("Ditambahkan ke favorit");
  }
  renderFavorites();
  const btn = $("#btn-toggle-fav");
  if (btn) {
    btn.innerHTML = `<i data-lucide="heart"></i> ${state.favorites.has(productId) ? "Hapus Favorit" : "Favorit"}`;
    lucide.createIcons();
  }
}

function getPaymentDestination(method, payment = null) {
  const settings = state.storeSettings;
  const destinations = {
    QRIS: {
      label: "QRIS",
      value: settings.qris_image_url,
      accountName: settings.qris_account_name,
      image: true,
    },
    DANA: {
      label: "DANA",
      value: settings.dana_number,
      accountName: settings.dana_account_name,
    },
    GOPAY: {
      label: "GoPay",
      value: settings.gopay_number,
      accountName: settings.gopay_account_name,
    },
    SHOPEEPAY: {
      label: "ShopeePay",
      value: settings.shopeepay_number,
      accountName: settings.shopeepay_account_name,
    },
    SEABANK: {
      label: "SeaBank",
      value: settings.seabank_account_number,
      accountName: settings.seabank_account_name,
    },
    BNI: {
      label: "BNI",
      value: settings.bni_account_number,
      accountName: settings.bni_account_name,
    },
  };
  const destination = destinations[method] || {
    label: method || "Metode pembayaran",
    value: "",
    accountName: "",
  };

  const savedDestination =
    payment?.raw_webhook_payload?.payment_destination;
  return savedDestination
    ? {
      ...destination,
      value: savedDestination.value || "",
      accountName: savedDestination.account_name || "",
    }
    : destination;
}

function renderPaymentDestination(method, container) {
  container.replaceChildren();
  const destination = getPaymentDestination(method);

  const title = document.createElement("strong");
  title.textContent = destination.label;
  container.appendChild(title);

  if (destination.value) {
    if (destination.image) {
      const image = document.createElement("img");
      image.src = destination.value;
      image.alt = "QRIS tujuan pembayaran";
      image.style.cssText = "display:block;width:min(100%,280px);margin:12px auto;border-radius:12px;";
      container.appendChild(image);
    } else {
      const account = document.createElement("div");
      account.style.marginTop = "8px";
      account.textContent = destination.value;
      container.appendChild(account);
    }

    const owner = document.createElement("div");
    owner.style.marginTop = "4px";
    owner.textContent = `a.n. ${destination.accountName}`;
    container.appendChild(owner);
  } else {
    const warning = document.createElement("div");
    warning.style.marginTop = "8px";
    warning.textContent = "Detail metode ini belum diatur. Silakan hubungi admin.";
    container.appendChild(warning);
  }
}

// ==================== MANUAL PAYMENT CHECKOUT ====================
async function openCheckout(p) {
  const adminFee = Number(state.storeSettings.admin_fee || 2500);
  const total = Number(p.price) + adminFee;
  const body = $("#checkout-modal-body");
  openModal("checkout-modal");

  body.innerHTML = `
    <div class="spec-box">
      <span>Produk Dipilih</span>
      <strong>${p.title}</strong>
    </div>
    <div class="spec-box" style="display:flex;flex-direction:column;gap:6px;">
      <div style="display:flex;justify-content:space-between;"><span>Harga Akun</span><strong>${formatRupiah(p.price)}</strong></div>
      <div style="display:flex;justify-content:space-between;"><span>Biaya Layanan</span><strong>${formatRupiah(adminFee)}</strong></div>
      <hr style="border-color:var(--border);" />
      <div style="display:flex;justify-content:space-between;font-size:15px;"><span>Total Pembayaran</span><strong style="color:var(--purple);">${formatRupiah(total)}</strong></div>
    </div>
    <div class="form-group">
      <label for="checkout-customer-phone">Nomor WhatsApp kamu</label>
      <input type="tel" id="checkout-customer-phone" value="${String(state.profile?.phone || "").replace(/["&<>]/g, "")}" placeholder="08xxxxxxxxxx" required />
      <small>Gunakan nomor WhatsApp yang akan mengirim bukti transfer ke bot.</small>
    </div>
    <div class="form-group">
      <label for="checkout-voucher">Kode Voucher (Opsional)</label>
      <div class="input-wrap"><i data-lucide="ticket"></i><input type="text" id="checkout-voucher" placeholder="Masukkan kode voucher" /></div>
    </div>
    <div class="form-group">
      <label for="checkout-method">Pilih Metode Pembayaran</label>
      <select id="checkout-method" class="select-input" style="width:100%;padding:12px;">
        <option value="QRIS">QRIS</option>
        <option value="DANA">DANA</option>
        <option value="GOPAY">GoPay</option>
        <option value="SHOPEEPAY">ShopeePay</option>
        <option value="SEABANK">SeaBank</option>
        <option value="BNI">BNI</option>
      </select>
    </div>
    <div id="checkout-payment-destination" class="spec-box"></div>
    <p style="font-size:12px;color:var(--text-sec);">
      Setelah transfer, kirim screenshot bukti ke WhatsApp bot. Admin akan mengecek dana sebelum data akun dikirim.
    </p>
    <button id="btn-confirm-checkout" class="btn btn-primary btn-full">
      Buat Pesanan
    </button>
  `;
  lucide.createIcons();

  const methodSelect = $("#checkout-method");
  const destinationContainer = $("#checkout-payment-destination");
  const confirmButton = $("#btn-confirm-checkout");
  const updateDestination = () => {
    renderPaymentDestination(methodSelect.value, destinationContainer);
    const destination = getPaymentDestination(methodSelect.value);
    confirmButton.disabled =
      !destination.value || !destination.accountName;
  };
  updateDestination();
  methodSelect.addEventListener("change", updateDestination);

  confirmButton.addEventListener("click", async () => {
    const method = methodSelect.value;
    const voucherCode = $("#checkout-voucher").value.trim();
    const phone = $("#checkout-customer-phone").value.trim();
    await submitOrder(p, method, voucherCode, phone);
  });
}


async function submitOrder(product, paymentMethod, voucherCode, customerPhone) {
  if (!useSupabase || !supabase) {
    showToast("Supabase belum dikonfigurasi.");
    return;
  }

  const normalizedPhone = customerPhone.replace(/\D/g, "");
  if (
    !/^(?:62|0|8)\d{8,13}$/.test(normalizedPhone)
  ) {
    showToast("Masukkan nomor WhatsApp Indonesia yang valid.");
    return;
  }

  const button = $("#btn-confirm-checkout");

  if (button?.disabled) return;

  if (button) {
    button.disabled = true;
    button.textContent = "Memproses pesanan...";
  }

  try {
    // Ambil sesi login terbaru
    let { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) {
      throw new Error(sessionError.message);
    }

    let session = sessionData?.session;

    if (!session) {
      throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
    }

    // Refresh token jika hampir kedaluwarsa
    if (
      session.expires_at &&
      session.expires_at * 1000 <= Date.now() + 60000
    ) {
      const { data, error } = await supabase.auth.refreshSession();

      if (error || !data?.session) {
        throw new Error("Sesi login berakhir. Silakan login kembali.");
      }

      session = data.session;
    }

    // Pastikan token tersedia
    if (!session.access_token) {
      throw new Error("Token autentikasi tidak tersedia.");
    }

    // Kirim pesanan ke Edge Function
    const { data, error } = await supabase.functions.invoke(
      "create-order",
      {
        body: {
          product_id: product.id,
          payment_method: paymentMethod,
          voucher_code: voucherCode || null,
          customer_phone: customerPhone,
        },
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      }
    );

    if (error) {
      let message = error.message || "Gagal membuat pesanan.";

      if (error.context instanceof Response) {
        try {
          const responseData = await error.context.clone().json();
          message =
            responseData.error ||
            responseData.message ||
            message;
        } catch {
          // Gunakan pesan error bawaan.
        }
      }

      throw new Error(message);
    }

    if (!data || data.error) {
      throw new Error(data?.error || "Respons server tidak valid.");
    }

    if (!data.order || !data.payment) {
      throw new Error("Data pesanan atau pembayaran tidak lengkap.");
    }

    showToast(
      `Pesanan ${data.order.order_number} berhasil dibuat.`
    );

    closeModal("checkout-modal");

    await loadOrders();
    renderOrders();
    switchView("orders");
    startOrderPolling(true);

  } catch (error) {
    console.error("CREATE ORDER ERROR:", error);
    showToast(error.message || "Terjadi kesalahan saat checkout.");

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Buat Pesanan";
    }
  }
}


// ==================== NAVIGATION & EVENTS ====================
function switchView(viewName) {
  const nextIndex = APP_VIEW_ORDER.indexOf(viewName);
  if (nextIndex < 0) return;
  const nextView = $(`#view-${viewName}`);
  if (!nextView) return;

  const previousIndex = APP_VIEW_ORDER.indexOf(activeViewName);
  const main = $(".app-main");
  if (main) {
    main.dataset.transitionDirection =
      nextIndex >= previousIndex ? "forward" : "back";
  }

  $$(".view").forEach((v) => v.classList.remove("active"));
  nextView.classList.add("active");
  activeViewName = viewName;
  $$(".nav-item").forEach((item) => {
    const active = item.dataset.nav === viewName;
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  $(".bottom-nav")?.style.setProperty("--active-nav-index", String(nextIndex));
  if (viewName === "explore") renderExplore();
  if (viewName === "favorites") renderFavorites();
  if (viewName === "orders") renderOrders();
}

function bindBottomNavDrag() {
  const nav = $(".bottom-nav");
  if (!nav) return;

  const items = [...nav.querySelectorAll(".nav-item")];
  if (items.length !== APP_VIEW_ORDER.length) return;

  let drag = null;
  let suppressNextClick = false;
  let suppressClickTimer = null;

  const getIndexAtX = (clientX) => {
    const first = items[0].getBoundingClientRect();
    const last = items[items.length - 1].getBoundingClientRect();
    const firstCenter = first.left + first.width / 2;
    const lastCenter = last.left + last.width / 2;
    const step = (lastCenter - firstCenter) / (items.length - 1);
    if (step <= 0) return APP_VIEW_ORDER.indexOf(activeViewName);
    return Math.max(0, Math.min(items.length - 1, (clientX - firstCenter) / step));
  };

  nav.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (!(event.target instanceof Element) || !event.target.closest(".nav-item")) return;

    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      isDragging: false,
    };
  });

  document.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;

    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.isDragging) {
      if (Math.abs(deltaX) < 7 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
      drag.isDragging = true;
      nav.classList.add("is-dragging");
    }

    if (Math.abs(deltaY) > Math.abs(deltaX) * 1.25) return;
    if (event.cancelable) event.preventDefault();
    nav.style.setProperty("--active-nav-index", getIndexAtX(event.clientX).toFixed(3));
  }, { passive: false });

  document.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;

    const wasDragging = drag.isDragging;
    drag = null;
    if (!wasDragging) return;

    nav.classList.remove("is-dragging");
    const selectedIndex = Math.round(getIndexAtX(event.clientX));
    const selectedView = APP_VIEW_ORDER[selectedIndex];
    if (selectedView === activeViewName) {
      nav.style.setProperty("--active-nav-index", String(selectedIndex));
    } else if (selectedView) {
      switchView(selectedView);
    }

    suppressNextClick = true;
    window.clearTimeout(suppressClickTimer);
    suppressClickTimer = window.setTimeout(() => {
      suppressNextClick = false;
    }, 250);
  });

  document.addEventListener("pointercancel", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = null;
    nav.classList.remove("is-dragging");
    nav.style.setProperty(
      "--active-nav-index",
      String(APP_VIEW_ORDER.indexOf(activeViewName))
    );
  });

  nav.addEventListener("click", (event) => {
    if (!suppressNextClick) return;
    event.preventDefault();
    event.stopPropagation();
    suppressNextClick = false;
    window.clearTimeout(suppressClickTimer);
  }, true);
}

function bindViewSwipe() {
  const main = $(".app-main");
  if (!main) return;

  let gestureStart = null;
  let touchStart = null;
  let suppressNextClick = false;

  const isExcludedTarget = (target) => target.closest(
    "button, a, input, select, textarea, .category-pills, .banner-carousel, .horizontal-scroll-grid"
  );
  const navigateBySwipe = (startX, startY, endX, endY) => {
    const deltaX = endX - startX;
    const deltaY = endY - startY;
    if (Math.abs(deltaX) < 56 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;

    const currentIndex = APP_VIEW_ORDER.indexOf(activeViewName);
    const nextIndex = currentIndex + (deltaX < 0 ? 1 : -1);
    if (nextIndex < 0 || nextIndex >= APP_VIEW_ORDER.length) return;

    suppressNextClick = true;
    switchView(APP_VIEW_ORDER[nextIndex]);
    setTimeout(() => {
      suppressNextClick = false;
    }, 0);
  };

  main.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") return;
    if (!event.isPrimary || event.button !== 0) {
      gestureStart = null;
      main.classList.remove("is-swiping");
      return;
    }

    if (isExcludedTarget(event.target)) {
      gestureStart = null;
      main.classList.remove("is-swiping");
      return;
    }

    gestureStart = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    main.classList.add("is-swiping");
  });

  main.addEventListener("pointerup", (event) => {
    if (event.pointerType === "touch") return;
    if (!gestureStart || event.pointerId !== gestureStart.pointerId) return;

    const { x, y } = gestureStart;
    gestureStart = null;
    main.classList.remove("is-swiping");
    navigateBySwipe(x, y, event.clientX, event.clientY);
  });

  main.addEventListener("pointercancel", () => {
    gestureStart = null;
    main.classList.remove("is-swiping");
  });

  main.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || isExcludedTarget(event.target)) {
      touchStart = null;
      return;
    }

    const touch = event.touches[0];
    touchStart = { x: touch.clientX, y: touch.clientY };
    main.classList.add("is-swiping");
  }, { passive: true });

  main.addEventListener("touchend", (event) => {
    if (!touchStart) return;
    const start = touchStart;
    const touch = event.changedTouches[0];
    touchStart = null;
    main.classList.remove("is-swiping");
    if (touch) navigateBySwipe(start.x, start.y, touch.clientX, touch.clientY);
  }, { passive: true });

  main.addEventListener("touchcancel", () => {
    touchStart = null;
    main.classList.remove("is-swiping");
  }, { passive: true });

  main.addEventListener("click", (event) => {
    if (!suppressNextClick) return;
    event.preventDefault();
    event.stopPropagation();
    suppressNextClick = false;
  }, true);
}

function bindEvents() {
  // Auth switches
  $("#btn-show-register").addEventListener("click", () => {
    $("#login-form").classList.add("hidden");
    $("#register-form").classList.remove("hidden");
    $("#auth-subtitle").textContent = "Buat akun baru JEWEL STORE";
  });
  $("#btn-show-forgot").addEventListener("click", () => {
    $("#login-form").classList.add("hidden");
    $("#forgot-form").classList.remove("hidden");
    $("#auth-subtitle").textContent = "Reset password akun Anda";
  });
  $$(".btn-back-login").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("#register-form").classList.add("hidden");
      $("#forgot-form").classList.add("hidden");
      $("#login-form").classList.remove("hidden");
      $("#auth-subtitle").textContent = "Masuk untuk mulai berbelanja akun MLBB premium";
    })
  );

  // Show/hide password
  $$(".toggle-pw").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = $(`#${btn.dataset.target}`);
      input.type = input.type === "password" ? "text" : "password";
    });
  });

  // Login Submit
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!useSupabase) return showToast("Supabase belum dikonfigurasi di config.js");
    const email = $("#login-email").value.trim();
    const password = $("#login-password").value;
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return showToast(error.message);
    await handleAuthenticated(data.user);
  });

  // Register Submit
  $("#register-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!useSupabase) return showToast("Supabase belum dikonfigurasi di config.js");
    const fullName = $("#reg-name").value.trim();
    const email = $("#reg-email").value.trim();
    const password = $("#reg-password").value;
    let emailRedirectTo;
    try {
      emailRedirectTo = getEmailVerificationUrl();
    } catch (error) {
      return showToast(error.message);
    }

    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName },
        emailRedirectTo,
      },
    });
    if (error) return showToast(error.message);
    showToast("Registrasi berhasil! Silakan cek email atau login.");
    $$(".btn-back-login")[0].click();
  });

  // Forgot Password
  $("#forgot-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!useSupabase) return showToast("Supabase belum dikonfigurasi di config.js");
    const email = $("#forgot-email").value.trim();
    const { error } = await supabase.auth.resetPasswordForEmail(email);
    if (error) return showToast(error.message);
    showToast("Link reset password telah dikirim ke email Anda.");
  });

  // Bottom Nav & shortcuts
  bindViewSwipe();
  bindBottomNavDrag();
  $$("[data-nav]").forEach((el) => {
    el.addEventListener("click", () => switchView(el.dataset.nav));
  });

  const customerMenuButton = $("#btn-customer-more");
  const customerMenu = $("#customer-more-menu");
  const closeCustomerMenu = () => {
    customerMenu.classList.add("hidden");
    customerMenuButton.setAttribute("aria-expanded", "false");
  };
  customerMenuButton.addEventListener("click", () => {
    const isOpening = customerMenu.classList.contains("hidden");
    customerMenu.classList.toggle("hidden", !isOpening);
    customerMenuButton.setAttribute("aria-expanded", String(isOpening));
  });
  customerMenu.addEventListener("click", (event) => {
    const isNavigationShortcut = event.composedPath().some(
      (target) => target instanceof Element && target.matches("[data-nav]")
    );
    if (isNavigationShortcut) closeCustomerMenu();
  });
  document.addEventListener("click", (event) => {
    const clickPath = event.composedPath();
    if (!clickPath.includes(customerMenu) && !clickPath.includes(customerMenuButton)) {
      closeCustomerMenu();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeCustomerMenu();
  });

  // Category Pills
  $$("#explore-categories .cat-pill, #home-categories .cat-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.exploreCategory = pill.dataset.cat;
      state.explorePage = 1;
      $$(".cat-pill").forEach((p) => p.classList.toggle("active", p.dataset.cat === state.exploreCategory));
      if (pill.closest("#home-categories")) switchView("explore");
      else renderExplore();
    });
  });

  // Search with debounce
  $("#home-search-input").addEventListener(
    "input",
    debounce((e) => {
      state.exploreSearch = e.target.value;
      $("#explore-search-input").value = e.target.value;
      switchView("explore");
    }, 350)
  );
  $("#explore-search-input").addEventListener(
    "input",
    debounce((e) => {
      state.exploreSearch = e.target.value;
      state.explorePage = 1;
      renderExplore();
    }, 300)
  );

  $("#explore-sort").addEventListener("change", (e) => {
    state.exploreSort = e.target.value;
    renderExplore();
  });

  // Modal close
  $$("[data-close]").forEach((el) => {
    el.addEventListener("click", () => {
      closeModal(el.dataset.close);
      if (el.dataset.close === "notif-modal") {
        $("#btn-notifications").setAttribute("aria-expanded", "false");
      }
    });
  });

  // Notifications
  $("#btn-notifications").addEventListener("click", () => {
    const body = $("#notif-modal-body");
    body.replaceChildren();
    if (state.notifications.length) {
      const list = document.createElement("div");
      list.className = "notification-list";
      state.notifications.forEach((notification) => {
        const card = document.createElement("article");
        card.className = `notification-card${notification.is_read ? "" : " unread"}`;

        const icon = document.createElement("span");
        icon.className = "notification-card-icon";
        icon.innerHTML = `<i data-lucide="${notification.type === "payment" ? "wallet-cards" : "bell"}"></i>`;

        const content = document.createElement("div");
        content.className = "notification-card-content";
        const title = document.createElement("strong");
        title.textContent = notification.title || "Notifikasi";
        const message = document.createElement("p");
        message.textContent = notification.message || "";
        content.append(title, message);

        if (notification.created_at) {
          const time = document.createElement("time");
          time.dateTime = notification.created_at;
          time.textContent = new Date(notification.created_at).toLocaleString("id-ID");
          content.appendChild(time);
        }

        card.append(icon, content);
        list.appendChild(card);
      });
      body.appendChild(list);
    } else {
      const empty = document.createElement("div");
      empty.className = "notification-empty";
      empty.innerHTML = '<i data-lucide="bell-off"></i>';
      const message = document.createElement("p");
      message.textContent = "Belum ada notifikasi";
      empty.appendChild(message);
      body.appendChild(empty);
    }
    closeCustomerMenu();
    $("#btn-notifications").setAttribute("aria-expanded", "true");
    openModal("notif-modal");
  });

  // Edit Profile
  $("#btn-edit-profile").addEventListener("click", () => {
    $("#edit-full-name").value = state.profile?.full_name || "";
    $("#edit-phone").value = state.profile?.phone || "";
    openModal("edit-profile-modal");
  });
  $("#edit-profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!useSupabase) return showToast("Supabase belum dikonfigurasi");
    const full_name = $("#edit-full-name").value.trim();
    const phone = $("#edit-phone").value.trim();
    await supabase.from("profiles").update({ full_name, phone }).eq("id", state.user.id);
    state.profile = { ...state.profile, full_name, phone };
    $("#profile-name-display").textContent = full_name;
    closeModal("edit-profile-modal");
    showToast("Profil berhasil diperbarui");
  });

  $("#btn-admin-request-whatsapp-pairing").addEventListener("click", async (event) => {
    if (!useSupabase) return showToast("Supabase belum dikonfigurasi.");

    const button = event.currentTarget;
    const resultBox = $("#admin-whatsapp-pairing-result");
    const phone = $("#admin-whatsapp-pairing-phone").value.trim();
    const originalText = button.textContent;
    resultBox.classList.add("hidden");

    if (!phone) return showToast("Masukkan nomor WhatsApp yang akan ditautkan.");

    button.disabled = true;
    button.textContent = "Meminta kode...";
    try {
      const { data, error } = await supabase.functions.invoke(
        "whatsapp-bot-pairing",
        { body: { phone } }
      );

      if (error) {
        let message = error.message || "Gagal meminta kode pairing.";
        if (error.context instanceof Response) {
          try {
            const responseData = await error.context.clone().json();
            message = responseData.error || message;
          } catch {
            // Gunakan pesan error bawaan.
          }
        }
        throw new Error(message);
      }

      if (!data?.pairing_code) {
        throw new Error(data?.error || "Kode pairing tidak diterima.");
      }

      const botPhone = data.phone || phone;
      let saveWarning = "";
      try {
        const { data: settings, error: settingsError } = await supabase
          .from("admin_settings")
          .select("id")
          .limit(1)
          .maybeSingle();
        if (settingsError) throw settingsError;

        const saveResult = settings
          ? await supabase
              .from("admin_settings")
              .update({ whatsapp_bot_number: botPhone })
              .eq("id", settings.id)
          : await supabase
              .from("admin_settings")
              .insert({ whatsapp_bot_number: botPhone });
        if (saveResult.error) throw saveResult.error;
        state.storeSettings.whatsapp_bot_number = botPhone;
      } catch (saveError) {
        console.error("Save WhatsApp bot number:", saveError);
        saveWarning = " Nomor bot gagal disimpan ke pengaturan toko.";
      }

      resultBox.textContent =
        `Kode perangkat tertaut: ${data.pairing_code}. Di WhatsApp utama, buka Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon, lalu masukkan kode ini.${saveWarning}`;
      resultBox.classList.remove("hidden");
    } catch (error) {
      console.error("WhatsApp pairing code:", error);
      showToast(error.message || "Gagal meminta kode pairing.");
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  });

  // WhatsApp Support
  const openWA = () => {
    const wa = state.storeSettings.whatsapp_number || APP_CONFIG.DEFAULT_WHATSAPP;
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent("Halo Admin JEWEL STORE, saya butuh bantuan.")}`, "_blank");
  };
  $("#btn-wa-support-home").addEventListener("click", openWA);
  $("#btn-wa-support-profile").addEventListener("click", openWA);
  $("#btn-customer-menu-support").addEventListener("click", () => {
    closeCustomerMenu();
    openWA();
  });
  $("#btn-app-settings").addEventListener("click", () => showToast("Versi Aplikasi: 1.0.0 (Dark Neon)"));

  // Logout
  $("#btn-logout").addEventListener("click", async () => {
    const ok = await confirmAction("Keluar Akun", "Apakah Anda yakin ingin keluar dari JEWEL STORE?");
    if (!ok) return;
    if (useSupabase) await supabase.auth.signOut();
    location.reload();
  });

  // Refresh products and payment status when returning from the checkout page.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible" && state.user && useSupabase) {
      await Promise.all([
        loadProducts(),
        loadOrders({ quiet: true }),
      ]);
      renderHome();
      renderExplore();
      renderFavorites();
      renderOrders();
      startOrderPolling();
    }
  });
}

initApp();
