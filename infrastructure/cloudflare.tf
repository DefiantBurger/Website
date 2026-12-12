provider "cloudflare" {
}

# The tunnel secret only needs to exist; cloudflared authenticates with the
# tunnel token derived from it.
resource "random_id" "tunnel_secret" {
  byte_length = 32
}

# The VM opens an outbound connection to Cloudflare, so the origin accepts no
# inbound web traffic and can only be reached through this zone.
resource "cloudflare_zero_trust_tunnel_cloudflared" "website" {
  account_id    = var.cloudflare_account_id
  name          = "personal-website"
  tunnel_secret = random_id.tunnel_secret.b64_std
  config_src    = "cloudflare"
}

data "cloudflare_zero_trust_tunnel_cloudflared_token" "website" {
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.website.id
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "website" {
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.website.id

  config = {
    ingress = [
      {
        hostname = var.domain
        service  = "http://localhost:80"
      },
      {
        service = "http_status:404"
      },
    ]
  }
}

# v5 takes the full name; "@" or a bare subdomain would diff on every plan.
resource "cloudflare_dns_record" "website" {
  zone_id = var.cloudflare_zone_id
  name    = var.domain
  content = "${cloudflare_zero_trust_tunnel_cloudflared.website.id}.cfargotunnel.com"
  type    = "CNAME"
  ttl     = 1
  proxied = true
  comment = "Route to the Cloudflare Tunnel on the flask VM"
}

# Proxied so www resolves to Cloudflare. The redirect rule below answers every
# request, so nothing is ever forwarded to the apex through this record.
resource "cloudflare_dns_record" "www" {
  zone_id = var.cloudflare_zone_id
  name    = "www.${var.domain}"
  content = var.domain
  type    = "CNAME"
  ttl     = 1
  proxied = true
  comment = "Redirected to the apex by cloudflare_ruleset.www_redirect"
}

# A zone allows only one ruleset per phase, so any other dynamic redirects
# belong in this resource as additional rules.
resource "cloudflare_ruleset" "www_redirect" {
  zone_id = var.cloudflare_zone_id
  name    = "Redirect www to apex"
  kind    = "zone"
  phase   = "http_request_dynamic_redirect"

  rules = [
    {
      action      = "redirect"
      expression  = "(http.host eq \"www.${var.domain}\")"
      description = "301 www to apex"
      enabled     = true

      action_parameters = {
        from_value = {
          status_code           = 301
          preserve_query_string = true
          target_url = {
            expression = "concat(\"https://${var.domain}\", http.request.uri.path)"
          }
        }
      }
    },
  ]
}

# Adds cf-ipcity, cf-region, cf-postal-code, etc. to requests sent to the origin.
# Used by /api/about-you/request-context/ instead of a third-party lookup.
resource "cloudflare_managed_transforms" "website" {
  zone_id = var.cloudflare_zone_id

  managed_request_headers = [
    {
      id      = "add_visitor_location_headers"
      enabled = true
    },
  ]
  # The API returns an empty list; null here would diff against it.
  managed_response_headers = []
}

# Adds Cf-Pseudo-IPv4 to IPv6 requests, which Nginx keys its per-visitor limits on. Not
# overwrite_header: that replaces CF-Connecting-IP, which About You shows and geolocates.
resource "cloudflare_zone_setting" "pseudo_ipv4" {
  zone_id    = var.cloudflare_zone_id
  setting_id = "pseudo_ipv4"
  value      = "add_header"
}

locals {
  zone_settings = {
    always_use_https         = "on"
    automatic_https_rewrites = "on"
    min_tls_version          = "1.2"
    tls_1_3                  = "on"
  }
}

# Edge-side versions of Nginx's HTTPS redirect and HSTS header. Nginx keeps both
# so the site stays HTTPS-only if these are ever lost.
resource "cloudflare_zone_setting" "website" {
  for_each = local.zone_settings

  zone_id    = var.cloudflare_zone_id
  setting_id = each.key
  value      = each.value
}

# Separate because its value is an object. Matches Nginx's header.
resource "cloudflare_zone_setting" "hsts" {
  zone_id    = var.cloudflare_zone_id
  setting_id = "security_header"
  value = {
    strict_transport_security = {
      enabled            = true
      max_age            = 31536000
      include_subdomains = true
      preload            = false
      nosniff            = false
    }
  }
}

# These settings always exist on a zone, so importing them lets plan diff
# against the live values. Safe to delete once an apply has run.
import {
  for_each = local.zone_settings
  to       = cloudflare_zone_setting.website[each.key]
  id       = "${var.cloudflare_zone_id}/${each.key}"
}

import {
  to = cloudflare_zone_setting.hsts
  id = "${var.cloudflare_zone_id}/security_header"
}

# Cloudflare is the registrar, so it publishes the DS record itself.
resource "cloudflare_zone_dnssec" "website" {
  zone_id = var.cloudflare_zone_id
  status  = "active"
}

# Cloudflare's edge certs (Google Trust Services, Let's Encrypt, SSL.com) and
# Better Stack's status page cert (Let's Encrypt) are the only issuers needed.
resource "cloudflare_dns_record" "caa" {
  for_each = toset(["pki.goog", "letsencrypt.org", "ssl.com"])

  zone_id = var.cloudflare_zone_id
  name    = var.domain
  type    = "CAA"
  ttl     = 1

  data = {
    flags = 0
    tag   = "issue"
    value = each.value
  }
}

# Must stay DNS only, or Better Stack can't serve the page or renew its cert.
resource "cloudflare_dns_record" "status" {
  zone_id = var.cloudflare_zone_id
  name    = "status.${var.domain}"
  content = "statuspage.betteruptime.com"
  type    = "CNAME"
  ttl     = 3600
  proxied = false
  comment = "Better Stack status page"
}

resource "cloudflare_dns_record" "google_verification" {
  zone_id = var.cloudflare_zone_id
  name    = var.domain
  content = "\"google-site-verification=S2_J8VjZGHhEme8vuZRw_kri4SnOEaIxTzRTbf9DECE\""
  type    = "TXT"
  ttl     = 3600
  comment = "Google Search Console ownership"
}

# Read back so the rua address (from DMARC Management) stays out of the repo.
data "cloudflare_dns_record" "dmarc" {
  zone_id = var.cloudflare_zone_id
  filter = {
    type = "TXT"
    name = { exact = "_dmarc.${var.domain}" }
  }
}

# Created by DMARC Management, whose rua address receives the reports. Nothing
# sends mail as this domain, so anything claiming to is rejected.
resource "cloudflare_dns_record" "dmarc" {
  zone_id = var.cloudflare_zone_id
  name    = "_dmarc.${var.domain}"
  content = "\"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s; ${regex("rua=[^;\"]+", data.cloudflare_dns_record.dmarc.content)}\""
  type    = "TXT"
  ttl     = 1
  comment = "No mail is sent from this domain"
}

# v4 -> v5 renames; the provider upgrades each one's state on the next plan.
# Safe to delete once an apply has run with v5.
moved {
  from = cloudflare_record.website
  to   = cloudflare_dns_record.website
}

moved {
  from = cloudflare_record.www
  to   = cloudflare_dns_record.www
}

moved {
  from = cloudflare_record.caa
  to   = cloudflare_dns_record.caa
}

moved {
  from = cloudflare_record.status
  to   = cloudflare_dns_record.status
}

moved {
  from = cloudflare_record.google_verification
  to   = cloudflare_dns_record.google_verification
}

moved {
  from = cloudflare_record.dmarc
  to   = cloudflare_dns_record.dmarc
}

moved {
  from = cloudflare_managed_headers.website
  to   = cloudflare_managed_transforms.website
}
