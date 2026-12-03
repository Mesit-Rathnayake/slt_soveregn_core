import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from mcp.remote_mcp_client import SLTMCPRemoteClient


class SLTCustomerAccountGateway:
    """
    SLTMobitel Customer Account, OTP Authentication & Fault Ticketing Gateway:
    - Connection-number + OTP (SMS/Email) authentication with automatic service-type detection.
    - Account overview including credit limit, current bill, data quota, current & previous tickets.
    - Least-loaded Round-Robin Technical Officer assignment with a configurable max In-Progress cap.
    - Plug-and-play ready for supervisor's upcoming live CRM / OTP API or MCP server.
    """

    MAX_IN_PROGRESS_PER_OFFICER = 2
    ACTIVE_WORKLOAD_STATUSES = {"IN_PROGRESS", "CONTACTED_CUSTOMER"}

    # Authentication & Caching Policy Constants
    OTP_TTL_SECONDS = 300            # 5 minutes to submit OTP
    OTP_MAX_ATTEMPTS = 3             # Max wrong OTP attempts before lockout
    OTP_RESEND_COOLDOWN_SECONDS = 45 # Cooldown between resends on same channel
    OTP_LOCKOUT_SECONDS = 300        # 5-minute lockout after max failed attempts
    PROFILE_CACHE_TTL_SECONDS = 120  # 2-minute TTL cache for live account profiles
    TOOL_CACHE_TTL_SECONDS = 60      # 1-minute TTL cache for live MCP chat lookups

    TECHNICAL_OFFICERS = [
        {
            "officer_id": "TO-101",
            "name": "Eng. Nimal Silva",
            "division": "Fibre & GPON Operations",
            "mobile": "071 800 1001",
            "email": "nimal.silva@slt.com.lk",
        },
        {
            "officer_id": "TO-102",
            "name": "Tech. Chamara Jayasinghe",
            "division": "PEOTV & Broadband Ops",
            "mobile": "071 800 1002",
            "email": "chamara.j@slt.com.lk",
        },
        {
            "officer_id": "TO-103",
            "name": "Eng. Kavindu Perera",
            "division": "Metro Access Maintenance",
            "mobile": "071 800 1003",
            "email": "kavindu.p@slt.com.lk",
        },
        {
            "officer_id": "TO-104",
            "name": "Tech. Sashini Wickramasinghe",
            "division": "Customer Field Operations",
            "mobile": "071 800 1004",
            "email": "sashini.w@slt.com.lk",
        },
    ]

    # Sample subscriber directory for stub mode (automatically maps connection number -> service type)
    SUBSCRIBER_DIRECTORY = {
        "0112456789": {
            "customer_name": "Kasun Perera",
            "mobile": "071 234 5678",
            "email": "kasun.perera@sltnet.lk",
            "service_segment": "Fibre",
            "service_category": "Fibre Broadband (FTTH)",
            "connection_status": "ACTIVE (GPON Online)",
            "subscribed_package": "Fibre Flash 25 (250 GB Anytime, 100 Mbps)",
            "monthly_rental_rs": 4790.0,
            "current_balance_rs": 4790.0,
            "credit_limit_rs": 15000.0,
            "data_total_gb": 250.0,
            "data_remaining_gb": 142.5,
            "quota_label": "Monthly Data Remaining",
            "quota_unit": "GB",
            "signal_metric_label": "Optical Rx Power",
            "signal_metric_value": "-18.2 dBm (Healthy)",
            "optical_rx_power_dbm": -18.2,
            "service_address": "No. 42, Galle Road, Colombo 03",
        },
        "0112889941": {
            "customer_name": "Dilani Fernando",
            "mobile": "077 891 2345",
            "email": "dilani.f@gmail.com",
            "service_segment": "Broadband",
            "service_category": "Home Broadband (4G LTE)",
            "connection_status": "ACTIVE (4G LTE Connected)",
            "subscribed_package": "Unlimited LTE Flash 10 (10 GB/day, 4G LTE)",
            "monthly_rental_rs": 4090.0,
            "current_balance_rs": 4090.0,
            "credit_limit_rs": 12000.0,
            "data_total_gb": 10.0,
            "data_remaining_gb": 7.4,
            "quota_label": "Daily High-Speed Quota",
            "quota_unit": "GB",
            "signal_metric_label": "4G LTE RSRP Signal",
            "signal_metric_value": "-76 dBm (Strong 4G+)",
            "optical_rx_power_dbm": -76.0,
            "service_address": "No. 18, Havelock Road, Colombo 05",
        },
        "0812233445": {
            "customer_name": "Ruwan Bandara",
            "mobile": "071 554 9087",
            "email": "ruwan.bandara@yahoo.com",
            "service_segment": "PEOTV",
            "service_category": "PEOTV Digital TV",
            "connection_status": "ACTIVE (STB Online)",
            "subscribed_package": "PEOTV Titanium (120+ Channels, HD Enabled)",
            "monthly_rental_rs": 2940.0,
            "current_balance_rs": 2940.0,
            "credit_limit_rs": 10000.0,
            "data_total_gb": 120.0,
            "data_remaining_gb": 120.0,
            "quota_label": "Active Channels",
            "quota_unit": "Channels",
            "signal_metric_label": "STB Signal / VLAN",
            "signal_metric_value": "HD Multicast OK (VLAN 40)",
            "optical_rx_power_dbm": -18.2,
            "service_address": "No. 74, Peradeniya Road, Kandy",
        },
        "0712345678": {
            "customer_name": "Nadeesha Silva",
            "mobile": "071 234 5678",
            "email": "nadeesha.s@mobitel.lk",
            "service_segment": "SLT Mobitel",
            "service_category": "SLT Mobitel Postpaid",
            "connection_status": "ACTIVE (4G / VoLTE)",
            "subscribed_package": "SLT Mobitel Postpaid Max (50 GB Anytime + Unlimited Calls)",
            "monthly_rental_rs": 1890.0,
            "current_balance_rs": 1890.0,
            "credit_limit_rs": 8000.0,
            "data_total_gb": 50.0,
            "data_remaining_gb": 31.8,
            "quota_label": "Mobile Data Remaining",
            "quota_unit": "GB",
            "signal_metric_label": "Network / SIM Status",
            "signal_metric_value": "4G VoLTE Active (eSIM Ready)",
            "optical_rx_power_dbm": -82.0,
            "service_address": "No. 15, Nawala Road, Nugegoda",
        },
    }

    def __init__(
        self,
        api_key: str | None = None,
        api_endpoint: str | None = None,
        env_path: Path | None = None,
        remote_mcp: SLTMCPRemoteClient | None = None,
    ):
        self.env_path = env_path or (Path(__file__).resolve().parents[2] / ".env")
        loaded_key, loaded_endpoint = self._load_env_credentials()
        self.api_key = api_key or os.getenv("SLT_CUSTOMER_DATA_API_KEY") or loaded_key
        self.api_endpoint = (
            api_endpoint
            or os.getenv("SLT_CUSTOMER_DATA_ENDPOINT")
            or loaded_endpoint
            or "https://api.slt.lk/crm/v1/customer"
        )
        self.remote_mcp = remote_mcp or SLTMCPRemoteClient(env_path=self.env_path)
        self._lock = threading.RLock()
        self._otp_store: dict[str, dict] = {}
        self._otp_lockouts: dict[str, float] = {}
        self._live_authenticated: dict[str, dict] = {}
        self._profile_cache: dict[str, tuple[float, dict]] = {}
        self._tool_cache: dict[str, tuple[float, dict]] = {}
        self._raw_usage_debug: dict[str, dict] = {}
        self._rr_pointer: int = 0
        self._mock_tickets = [
            {
                "ticket_id": "FLT-2026-1042",
                "account_id": "SLT-ACC-0112456789",
                "service_type": "Fibre Broadband (FTTH)",
                "fault_category": "Wi-Fi / Router Hardware Issue",
                "led_status": "All Lights Green",
                "router_restarted": True,
                "affected_devices": "All Devices",
                "issue_started": "1-2 days ago",
                "impact_level": "Medium (Degraded Service)",
                "contact_name": "Kasun Perera",
                "contact_number": "071 234 5678",
                "service_address": "No. 42, Galle Road, Colombo 03",
                "preferred_visit_slot": "Morning (08:00 - 12:00)",
                "status": "RESOLVED",
                "priority": "NORMAL",
                "target_sla": "Within 8 Hours",
                "created_at": "2026-10-15T09:30:00Z",
                "resolved_at": "2026-10-15T13:45:00Z",
                "issue_description": "Wi-Fi password reset and 5GHz channel optimization",
                "assigned_team": "SLT Regional Fibre Operations",
                "assigned_officer": "Eng. Nimal Silva",
                "officer_updates": [
                    {
                        "timestamp": "2026-10-15T11:10:00Z",
                        "officer_name": "Eng. Nimal Silva",
                        "channel": "Phone Call",
                        "message": "Contacted customer and assisted with 5GHz channel optimization. Speed confirmed normal.",
                        "internal_note": "ONT Rx power healthy at -18.2 dBm.",
                        "status_change": "RESOLVED"
                    }
                ]
            },
            {
                "ticket_id": "FLT-2026-2108",
                "account_id": "SLT-ACC-0112889941",
                "service_type": "Home Broadband (4G LTE)",
                "fault_category": "Red LOS / Blinking PON LED",
                "led_status": "LOS Red (Solid or Blinking)",
                "router_restarted": True,
                "affected_devices": "All Devices (Wi-Fi & Ethernet)",
                "issue_started": "Today",
                "impact_level": "Critical (Work / Business Halted)",
                "contact_name": "Dilani Fernando",
                "contact_number": "077 891 2345",
                "service_address": "No. 18, Havelock Road, Colombo 05 (Near Police Park)",
                "preferred_visit_slot": "Morning (08:00 - 12:00)",
                "status": "IN_PROGRESS",
                "priority": "CRITICAL / HIGH",
                "target_sla": "Within 4 Hours (High Priority Optical/Line Fault)",
                "created_at": "2026-11-20T06:15:00Z",
                "issue_description": "Signal dropped after heavy rain this morning. Restarted router twice.",
                "assigned_team": "SLT Regional Fibre Operations & GPON Maintenance",
                "assigned_officer": "Eng. Nimal Silva",
                "officer_updates": []
            },
            {
                "ticket_id": "FLT-2026-2114",
                "account_id": "SLT-ACC-0812233445",
                "service_type": "PEOTV",
                "fault_category": "Channel Freezing / Pixelation",
                "led_status": "All Lights Green (No Internet)",
                "router_restarted": True,
                "affected_devices": "PEOTV / Telephone Handset Only",
                "issue_started": "1-2 days ago",
                "impact_level": "Medium (Degraded Service)",
                "contact_name": "Ruwan Bandara",
                "contact_number": "071 554 9087",
                "service_address": "No. 74, Peradeniya Road, Kandy",
                "preferred_visit_slot": "Afternoon (12:00 - 16:00)",
                "status": "IN_PROGRESS",
                "priority": "NORMAL",
                "target_sla": "Within 8 Hours",
                "created_at": "2026-11-20T04:40:00Z",
                "issue_description": "HD channels freezing every 2-3 minutes on PEOTV Set-Top Box even though Fibre internet works fine.",
                "assigned_team": "PEOTV Regional Maintenance & Headend Ops",
                "assigned_officer": "Tech. Chamara Jayasinghe",
                "officer_updates": [
                    {
                        "timestamp": "2026-11-20T05:20:00Z",
                        "officer_name": "Tech. Chamara Jayasinghe",
                        "channel": "SMS Notification",
                        "message": "We are checking your IPTV multicast profile and will call before the afternoon visit.",
                        "internal_note": "Checking STB Ethernet port 4 VLAN binding.",
                        "status_change": "IN_PROGRESS"
                    }
                ]
            }
        ]

    def _load_env_credentials(self) -> tuple[str, str]:
        if not self.env_path.exists():
            return "", ""
        key, endpoint = "", ""
        try:
            for line in self.env_path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line.startswith("SLT_CUSTOMER_DATA_API_KEY="):
                    val = line.split("=", 1)[1].strip().strip('"').strip("'")
                    if val and not val.startswith("REPLACE_") and not val.startswith("INSERT_"):
                        key = val
                elif line.startswith("SLT_CUSTOMER_DATA_ENDPOINT="):
                    val = line.split("=", 1)[1].strip().strip('"').strip("'")
                    if val and not val.startswith("REPLACE_"):
                        endpoint = val
        except Exception:
            pass
        return key, endpoint

    @property
    def is_live_crm_enabled(self) -> bool:
        """Returns True if a live CRM API key is configured by the supervisor."""
        return bool(
            self.api_key
            and not self.api_key.startswith("REPLACE_")
            and not self.api_key.startswith("INSERT_")
            and len(self.api_key) > 8
        )

    @property
    def is_live_mcp_enabled(self) -> bool:
        """Returns True if the live SLTMobitel MCP Hub (`mcphub.sltdigitallab.lk`) is configured."""
        return bool(self.remote_mcp and self.remote_mcp.is_configured)

    def is_live_authenticated(self, identifier: str) -> bool:
        digits = self._normalize_connection_number(identifier)
        with self._lock:
            return digits in self._live_authenticated

    @staticmethod
    def _normalize_connection_number(raw: str) -> str:
        digits = re.sub(r"\D", "", str(raw or ""))
        if digits.startswith("94") and len(digits) == 11:
            digits = "0" + digits[2:]
        return digits or "0112456789"

    @staticmethod
    def _mask_contact(value: str, channel: str) -> str:
        val = str(value or "").strip()
        if channel.upper() == "EMAIL" and "@" in val:
            local, domain = val.split("@", 1)
            # If already masked by upstream (e.g. XXXXXXox@gmail.com or sa***@gmail.com),
            # preserve visible characters and normalize mask runs to '****' (never turn XX... into XX***!).
            if "*" in local or re.search(r"[xX]{2,}", local):
                cleaned_local = re.sub(r"[xX*]{2,}", "****", local)
                return f"{cleaned_local}@{domain}"
            if len(local) >= 5:
                return f"{local[:2]}****{local[-2:]}@{domain}"
            if len(local) >= 2:
                return f"{local[:1]}****{local[-1:]}@{domain}"
            return f"{local[:1]}****@{domain}"

        # If phone/SMS is already masked by upstream (e.g. 077XXXX808 or XXXXXX8808), preserve visible digits
        if "*" in val or re.search(r"[xX]{2,}", val):
            return re.sub(r"[xX*]{2,}", "***", val)

        digits = re.sub(r"\D", "", val)
        if len(digits) >= 7:
            return f"{digits[:3]} *** {digits[-4:]}"
        return "***"

    def _lookup_subscriber_record(self, connection_number: str) -> dict:
        digits = self._normalize_connection_number(connection_number)
        if digits in self.SUBSCRIBER_DIRECTORY:
            return dict(self.SUBSCRIBER_DIRECTORY[digits])

        # Infer connection type automatically from Sri Lankan numbering prefixes
        if digits.startswith(("070", "071")):
            template = dict(self.SUBSCRIBER_DIRECTORY["0712345678"])
            template["mobile"] = f"{digits[:3]} {digits[3:6]} {digits[6:]}"
            return template
        if digits.startswith("081"):
            return dict(self.SUBSCRIBER_DIRECTORY["0812233445"])
        if digits.startswith(("011", "038", "031")):
            return dict(self.SUBSCRIBER_DIRECTORY["0112456789"])
        return dict(self.SUBSCRIBER_DIRECTORY["0112889941"])

    @staticmethod
    def _extract_mcp_field(data, *keys, default=""):
        if isinstance(data, dict):
            for k in keys:
                if k in data and data[k] not in (None, ""):
                    return data[k]
            for v in data.values():
                if isinstance(v, (dict, list)):
                    found = SLTCustomerAccountGateway._extract_mcp_field(v, *keys, default=None)
                    if found not in (None, ""):
                        return found
        elif isinstance(data, list):
            for item in data:
                if isinstance(item, (dict, list)):
                    found = SLTCustomerAccountGateway._extract_mcp_field(item, *keys, default=None)
                    if found not in (None, ""):
                        return found
        return default

    @staticmethod
    def _extract_mcp_str(data, *keys, default: str = "") -> str:
        """Like _extract_mcp_field, but strictly returns scalar strings/numbers (never raw dicts/lists)."""
        if isinstance(data, dict):
            for k in keys:
                if k in data:
                    val = data[k]
                    if isinstance(val, (str, int, float)) and str(val).strip():
                        return str(val).strip()
            for v in data.values():
                if isinstance(v, (dict, list)):
                    found = SLTCustomerAccountGateway._extract_mcp_str(v, *keys, default="")
                    if found:
                        return found
        elif isinstance(data, list):
            for item in data:
                if isinstance(item, (dict, list)):
                    found = SLTCustomerAccountGateway._extract_mcp_str(item, *keys, default="")
                    if found:
                        return found
        return default

    def get_contact_preview(self, connection_number: str) -> dict:
        """
        Returns partially masked SMS mobile number and Email preview so the customer
        can identify which contact will receive their 6-digit OTP.
        """
        digits = self._normalize_connection_number(connection_number)
        if len(digits) < 9 or len(digits) > 11:
            raise ValueError("Please enter a valid 9 to 11 digit SLTMobitel connection number.")

        if digits in self.SUBSCRIBER_DIRECTORY:
            sub = self.SUBSCRIBER_DIRECTORY[digits]
            return {
                "connection_number": digits,
                "masked_mobile": self._mask_contact(sub["mobile"], "SMS"),
                "masked_email": self._mask_contact(sub["email"], "EMAIL"),
                "is_live_account": False,
            }

        # For real MySLT accounts, exact registered contact is returned by SLT once OTP is triggered;
        # show partially masked connection number & registered MySLT hint upfront.
        masked_num = self._mask_contact(digits, "SMS")
        with self._lock:
            prev_entry = self._otp_store.get(digits) or {}
            known_sms = prev_entry.get("masked_mobile") or f"Registered mobile ({masked_num})"
            known_email = prev_entry.get("masked_email") or "Registered MySLT email"
        return {
            "connection_number": digits,
            "masked_mobile": known_sms,
            "masked_email": known_email,
            "is_live_account": self.is_live_mcp_enabled,
        }

    def _check_lockout(self, key: str) -> int:
        """Returns remaining lockout seconds if locked out, else 0."""
        now = time.time()
        with self._lock:
            until = self._otp_lockouts.get(key, 0.0)
            if until > now:
                return int(until - now) + 1
            self._otp_lockouts.pop(key, None)
            return 0

    def request_otp(self, connection_number: str, channel: str = "SMS") -> dict:
        """
        Initiates OTP authentication for a subscriber connection number.
        Enforces lockout, resend cooldown, TTL expiry, and attempt limits.
        - Demo directory numbers use the built-in demo OTP flow for safe testing.
        - Real SLT connection numbers route through the live SLTMobitel MCP Hub
          (`validate_customer_and_send_otp`) when configured.
        """
        digits = self._normalize_connection_number(connection_number)
        if len(digits) < 9 or len(digits) > 11:
            raise ValueError("Please enter a valid 9 to 11 digit SLTMobitel connection number (e.g. 0112456789 or 0712345678).")

        lock_rem = self._check_lockout(digits)
        if lock_rem > 0:
            raise ValueError(
                f"Too many failed verification attempts. Please wait {lock_rem} seconds before requesting a new OTP."
            )

        ch_raw = str(channel).strip().upper()
        ch = "EMAIL" if ch_raw == "EMAIL" else ("VOICE" if ch_raw == "VOICE" else "SMS")
        now = time.time()

        # Enforce resend cooldown when re-requesting on the same channel within 45s
        with self._lock:
            existing = self._otp_store.get(digits)
            if existing and existing.get("channel") == ch:
                sent_at = float(existing.get("sent_at", 0.0))
                elapsed = now - sent_at
                if elapsed < self.OTP_RESEND_COOLDOWN_SECONDS:
                    wait_s = int(self.OTP_RESEND_COOLDOWN_SECONDS - elapsed) + 1
                    raise ValueError(f"Please wait {wait_s} seconds before resending the OTP.")

        # Live SLTMobitel MCP Hub OTP for non-demo real subscriber numbers
        if digits not in self.SUBSCRIBER_DIRECTORY and self.is_live_mcp_enabled:
            media_map = {"SMS": 1, "EMAIL": 2, "VOICE": 3}
            mcp_res = self.remote_mcp.call_tool(
                "validate_customer_and_send_otp",
                {"telephone_no": digits, "otp_media": media_map.get(ch, 1)},
                timeout=20.0,
            )
            if mcp_res.get("ok"):
                data = mcp_res.get("data")
                raw_text = mcp_res.get("raw_text", "")
                session_id = self._extract_mcp_str(data, "session_id", "sessionId", "otpSessionId")
                if not session_id and raw_text:
                    m_sid = re.search(r"session[_\s-]*id[\"'=:\s]+([A-Za-z0-9_\-]+)", raw_text, re.IGNORECASE)
                    if m_sid:
                        session_id = m_sid.group(1)

                err_msg = self._extract_mcp_str(data, "error", "errorMessage")
                if not session_id and (err_msg or "not found" in raw_text.lower() or "invalid" in raw_text.lower()):
                    raise ValueError(err_msg or raw_text or "Could not validate this SLTMobitel connection number.")

                if session_id:
                    masked = self._extract_mcp_str(
                        data,
                        "email" if ch == "EMAIL" else "mobile",
                        "masked_email" if ch == "EMAIL" else "masked_mobile",
                        "masked_contact",
                        "maskedContact",
                        "masked_destination",
                        "contact",
                    )
                    if not masked and raw_text:
                        m_email = re.search(r"[A-Za-z0-9._*+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", raw_text)
                        m_phone = re.search(r"(?:\+?94|0|X{2,})[\dXx*\s-]{5,12}\d", raw_text)
                        if ch == "EMAIL" and m_email:
                            masked = m_email.group(0)
                        elif m_phone:
                            masked = m_phone.group(0).strip()
                    if not masked:
                        masked = self._mask_contact(digits, ch)
                    else:
                        masked = self._mask_contact(masked, ch)

                    sub_guess = self._lookup_subscriber_record(digits)
                    expires_at = now + self.OTP_TTL_SECONDS
                    with self._lock:
                        prev = self._otp_store.get(digits) or {}
                        self._otp_store[digits] = {
                            "mode": "LIVE_MCP",
                            "mcp_session_id": session_id,
                            "channel": ch,
                            "sent_at": now,
                            "expires_at": expires_at,
                            "attempts": 0,
                            "max_attempts": self.OTP_MAX_ATTEMPTS,
                            "service_segment": sub_guess["service_segment"],
                            "masked_mobile": masked if ch == "SMS" else prev.get("masked_mobile", ""),
                            "masked_email": masked if ch == "EMAIL" else prev.get("masked_email", ""),
                        }
                    return {
                        "sent": True,
                        "auth_mode": "LIVE_MCP_HUB",
                        "connection_number": digits,
                        "channel": ch,
                        "masked_destination": masked,
                        "expires_in_seconds": self.OTP_TTL_SECONDS,
                        "expires_at": int(expires_at),
                        "resend_cooldown_seconds": self.OTP_RESEND_COOLDOWN_SECONDS,
                        "max_attempts": self.OTP_MAX_ATTEMPTS,
                        "attempts_remaining": self.OTP_MAX_ATTEMPTS,
                        "detected_service_segment": sub_guess["service_segment"],
                        "demo_otp_code": None,
                        "message": f"A 6-digit verification code has been sent via {ch} to {masked}.",
                    }
            elif os.getenv("SLT_ENV", "dev").strip().lower() == "prod":
                raise ValueError("Verification service is temporarily unavailable. Please try again in a moment.")

        sub = self._lookup_subscriber_record(digits)
        otp_code = f"{secrets.randbelow(900000) + 100000}"
        expires_at = now + self.OTP_TTL_SECONDS
        masked_mobile = self._mask_contact(sub["mobile"], "SMS")
        masked_email = self._mask_contact(sub["email"], "EMAIL")
        masked_target = masked_email if ch == "EMAIL" else masked_mobile

        with self._lock:
            self._otp_store[digits] = {
                "mode": "DEMO_STUB",
                "otp": otp_code,
                "channel": ch,
                "sent_at": now,
                "expires_at": expires_at,
                "attempts": 0,
                "max_attempts": self.OTP_MAX_ATTEMPTS,
                "service_segment": sub["service_segment"],
                "masked_mobile": masked_mobile,
                "masked_email": masked_email,
            }

        return {
            "sent": True,
            "auth_mode": "DEMO_STUB",
            "connection_number": digits,
            "channel": ch,
            "masked_destination": masked_target,
            "masked_mobile": masked_mobile,
            "masked_email": masked_email,
            "expires_in_seconds": self.OTP_TTL_SECONDS,
            "expires_at": int(expires_at),
            "resend_cooldown_seconds": self.OTP_RESEND_COOLDOWN_SECONDS,
            "max_attempts": self.OTP_MAX_ATTEMPTS,
            "attempts_remaining": self.OTP_MAX_ATTEMPTS,
            "detected_service_segment": sub["service_segment"],
            "demo_otp_code": None if self.is_live_crm_enabled else otp_code,
            "message": f"A 6-digit OTP has been sent via {ch} to {masked_target}."
        }

    def verify_otp(self, connection_number: str, otp_code: str) -> dict:
        """Verifies the 6-digit OTP with strict attempt limits, lockout, and expiry enforcement."""
        digits = self._normalize_connection_number(connection_number)
        lock_rem = self._check_lockout(digits)
        if lock_rem > 0:
            return {
                "verified": False,
                "locked_out": True,
                "lockout_remaining_seconds": lock_rem,
                "attempts_remaining": 0,
                "max_attempts": self.OTP_MAX_ATTEMPTS,
                "error": f"Account temporarily locked after too many failed OTP attempts. Try again in {lock_rem}s.",
            }

        with self._lock:
            entry = self._otp_store.get(digits)
            if not entry:
                return {"verified": False, "error": "No active OTP found for this connection number. Please request a new OTP."}
            if time.time() > entry["expires_at"]:
                self._otp_store.pop(digits, None)
                return {"verified": False, "expired": True, "error": "OTP has expired. Please request a new OTP."}

            max_att = int(entry.get("max_attempts", self.OTP_MAX_ATTEMPTS))
            entry["attempts"] += 1
            attempts_left = max(0, max_att - entry["attempts"])
            mode = entry.get("mode", "DEMO_STUB")

            if mode == "DEMO_STUB":
                if not secrets.compare_digest(str(otp_code).strip(), entry["otp"]):
                    if attempts_left <= 0:
                        self._otp_store.pop(digits, None)
                        self._otp_lockouts[digits] = time.time() + self.OTP_LOCKOUT_SECONDS
                        return {
                            "verified": False,
                            "locked_out": True,
                            "lockout_remaining_seconds": self.OTP_LOCKOUT_SECONDS,
                            "attempts_remaining": 0,
                            "max_attempts": max_att,
                            "error": f"Maximum OTP attempts ({max_att}) exceeded. Locked for {self.OTP_LOCKOUT_SECONDS // 60} minutes.",
                        }
                    return {
                        "verified": False,
                        "attempts_remaining": attempts_left,
                        "max_attempts": max_att,
                        "error": f"Invalid OTP code. {attempts_left} attempt{'s' if attempts_left != 1 else ''} remaining.",
                    }
                self._otp_store.pop(digits, None)
                seg = entry["service_segment"]
            else:
                mcp_session_id = entry.get("mcp_session_id", "")
                seg = entry["service_segment"]

        if mode == "LIVE_MCP":
            mcp_res = self.remote_mcp.call_tool(
                "verify_otp_and_authenticate",
                {
                    "telephone_no": digits,
                    "session_id": mcp_session_id,
                    "otp_value": str(otp_code).strip(),
                },
                timeout=25.0,
            )
            data = mcp_res.get("data")
            raw_text = mcp_res.get("raw_text", "")
            err_msg = self._extract_mcp_str(data, "error", "errorMessage")
            failed = (
                not mcp_res.get("ok")
                or bool(err_msg)
                or (isinstance(data, dict) and data.get("success") is False)
                or ("invalid otp" in raw_text.lower() or "expired" in raw_text.lower() or "failed" in raw_text.lower())
            )
            if failed:
                if attempts_left <= 0:
                    with self._lock:
                        self._otp_store.pop(digits, None)
                        self._otp_lockouts[digits] = time.time() + self.OTP_LOCKOUT_SECONDS
                    return {
                        "verified": False,
                        "locked_out": True,
                        "lockout_remaining_seconds": self.OTP_LOCKOUT_SECONDS,
                        "attempts_remaining": 0,
                        "max_attempts": max_att,
                        "error": f"Maximum OTP attempts ({max_att}) exceeded. Please wait {self.OTP_LOCKOUT_SECONDS // 60} minutes and request a new OTP.",
                    }
                return {
                    "verified": False,
                    "attempts_remaining": attempts_left,
                    "max_attempts": max_att,
                    "error": f"Invalid or expired OTP code. {attempts_left} attempt{'s' if attempts_left != 1 else ''} remaining.",
                }

            with self._lock:
                self._otp_store.pop(digits, None)
                self._otp_lockouts.pop(digits, None)
                self._live_authenticated[digits] = {
                    "auth_data": data,
                    "raw_text": raw_text,
                    "authenticated_at": time.time(),
                }

            profile = self._build_live_mcp_profile(digits, auth_data=data, force_refresh=True)
            return {
                "verified": True,
                "auth_mode": "LIVE_MCP_HUB",
                "connection_number": digits,
                "account_id": profile["account_id"],
                "service_segment": profile["service_segment"],
                "profile": profile,
            }

        profile = self.get_account_profile(digits, service_segment=seg)
        return {
            "verified": True,
            "auth_mode": "DEMO_STUB",
            "connection_number": digits,
            "account_id": profile["account_id"],
            "service_segment": profile["service_segment"],
            "profile": profile,
        }

    def _find_officer(self, staff_id: str) -> dict | None:
        clean = str(staff_id or "").strip().upper()
        for o in self.TECHNICAL_OFFICERS:
            if o["officer_id"].upper() == clean or o["email"].upper() == clean:
                return dict(o)
        return None

    def request_officer_otp(self, staff_id: str, channel: str = "SMS") -> dict:
        """Initiates OTP authentication for a registered Technical Officer Staff ID."""
        officer = self._find_officer(staff_id)
        if not officer:
            raise ValueError(
                "Unregistered Technical Officer Staff ID. Use a valid SLT Staff ID (e.g. TO-101, TO-102, TO-103, TO-104)."
            )

        ch = "EMAIL" if str(channel).strip().upper() == "EMAIL" else "SMS"
        otp_code = f"{secrets.randbelow(900000) + 100000}"
        expires_at = time.time() + 300
        store_key = f"officer:{officer['officer_id'].upper()}"

        with self._lock:
            self._otp_store[store_key] = {
                "otp": otp_code,
                "channel": ch,
                "expires_at": expires_at,
                "attempts": 0,
                "officer": officer,
            }

        target_raw = officer["email"] if ch == "EMAIL" else officer["mobile"]
        masked_target = self._mask_contact(target_raw, ch)
        return {
            "sent": True,
            "staff_id": officer["officer_id"],
            "channel": ch,
            "masked_destination": masked_target,
            "expires_in_seconds": 300,
            "demo_otp_code": None if self.is_live_crm_enabled else otp_code,
            "message": f"A 6-digit officer verification OTP has been sent via {ch} to {masked_target}.",
        }

    def verify_officer_otp(self, staff_id: str, otp_code: str) -> dict:
        """Verifies a Technical Officer's 6-digit OTP and returns their verified staff profile."""
        officer = self._find_officer(staff_id)
        if not officer:
            return {"verified": False, "error": "Unregistered Staff ID."}

        store_key = f"officer:{officer['officer_id'].upper()}"
        with self._lock:
            entry = self._otp_store.get(store_key)
            if not entry:
                return {"verified": False, "error": "No active OTP found for this Staff ID. Please request a new OTP."}
            if time.time() > entry["expires_at"]:
                self._otp_store.pop(store_key, None)
                return {"verified": False, "error": "OTP has expired. Please request a new OTP."}

            entry["attempts"] += 1
            if entry["attempts"] > 5:
                self._otp_store.pop(store_key, None)
                return {"verified": False, "error": "Too many failed OTP attempts. Please request a new OTP."}

            if not secrets.compare_digest(str(otp_code).strip(), entry["otp"]):
                return {"verified": False, "error": "Invalid OTP code. Please check and try again."}

            self._otp_store.pop(store_key, None)

        return {
            "verified": True,
            "role": "Technical Officer",
            "staff_id": officer["officer_id"],
            "display_name": officer["name"],
            "division": officer["division"],
        }

    @staticmethod
    def _safe_float(val, default: float = 0.0) -> float:
        try:
            if isinstance(val, (int, float)):
                return float(val)
            m = re.search(r"-?\d+(?:\.\d+)?", str(val).replace(",", ""))
            return float(m.group(0)) if m else default
        except Exception:
            return default

    @classmethod
    def _parse_data_buckets(cls, gb_payload, main_pkg_name: str = "") -> list[dict]:
        """
        Deterministically parses SLT's `show_gb_balance` payload by explicit top-level MySLT section keys
        (`my_package_summary`/`my_package_info`, `extra_gb_data_summary`, `bonus_data_summary`,
        `vas_data_summary`/`vas_data`, `free_data_summary`) so categories can NEVER be shuffled or cross-contaminated.
        """
        if not isinstance(gb_payload, (dict, list)):
            return []

        root = gb_payload
        while isinstance(root, dict) and len(root) <= 3:
            inner = root.get("data") or root.get("usage_summary") or root.get("result") or root.get("dataBundle")
            if isinstance(inner, dict):
                root = inner
            else:
                break

        raw_buckets: list[dict] = []
        seen_keys: set[tuple] = set()
        norm_main = re.sub(r"[^a-z0-9]+", "", str(main_pkg_name or "").lower())

        def _route_top_key(top_key: str) -> str | None:
            tk = re.sub(r"free_?unit\w*", "", top_key.lower())
            if any(w in tk for w in ("my_package", "mypackage", "main_package", "base_package")) or tk in ("usagedetails", "usage_details"):
                return "Main Package"
            if any(w in tk for w in ("extra_gb", "extragb", "extra", "topup", "top_up")):
                return "Extra GB"
            if any(w in tk for w in ("bonus", "loyalty", "gift")):
                return "Bonus Data"
            if any(w in tk for w in ("vas", "addon", "add_on", "add-on", "addons", "add_ons", "bundle", "bbvas")):
                return "Data Add-On"
            if any(w in tk for w in ("free", "night", "happy", "midnight")):
                return "Free Data"
            return None

        def _fallback_category(raw_key: str, item_name: str = "", from_list: bool = False) -> str:
            n_norm = re.sub(r"[^a-z0-9]+", "", item_name.lower())
            if norm_main and n_norm and (n_norm == norm_main or norm_main in n_norm):
                return "Main Package"
            return cls._addon_category(f"{raw_key} {item_name}") if not from_list else (
                cls._addon_category(f"{raw_key} {item_name}")
                if cls._addon_category(f"{raw_key} {item_name}") != "Main Package"
                else "Data Add-On"
            )

        def _is_summary_key(raw_key: str, d: dict) -> bool:
            k = raw_key.lower()
            if any(w in k for w in ("summary", "total", "aggregate", "overall")):
                return True
            name_val = str(d.get("name") or d.get("package_name") or "").lower()
            return any(w in name_val for w in ("summary", "total add", "all add", "combined"))

        def _extract_one(d: dict, parent_key: str, locked_cat: str | None, from_list: bool = False) -> dict | None:
            metric_keys = (
                "limit", "used", "remaining", "remaining_gb", "total_gb", "used_gb",
                "volume", "package_limit", "available", "available_gb", "percentage",
                "allocated", "consumed", "balance", "quota", "data_limit", "data_used",
                "data_remaining", "totalInitialAmount", "initialAmount", "unusedAmount",
                "totalUnusedAmount", "usedAmount", "claim", "unclaimed",
            )
            if not any(k in d for k in metric_keys):
                return None

            def _pick_num(*keys):
                for k in keys:
                    if k in d and d[k] not in (None, ""):
                        return d[k]
                return None

            unit_raw = str(d.get("volume_unit") or d.get("unit") or d.get("measureUnit") or d.get("measureUnitName") or "GB").strip()
            lim_raw = _pick_num("limit", "total_gb", "totalGB", "volume", "package_limit", "allocated", "quota", "data_limit", "totalInitialAmount", "initialAmount")
            used_raw = _pick_num("used", "used_gb", "usedGB", "consumed", "data_used", "usedAmount", "totalUsedAmount", "claim")
            rem_raw = _pick_num("remaining", "remaining_gb", "remainingGB", "available", "available_gb", "balance", "data_remaining", "totalUnusedAmount", "unusedAmount", "unclaimed")

            limit_v = cls._to_gb(lim_raw, unit_raw) if lim_raw is not None else 0.0
            used_v = cls._to_gb(used_raw, unit_raw) if used_raw is not None else 0.0
            if rem_raw is not None:
                rem_v = cls._to_gb(rem_raw, unit_raw)
            elif limit_v > 0:
                rem_v = round(max(0.0, limit_v - used_v), 2)
            else:
                rem_v = 0.0

            name = str(
                d.get("name")
                or d.get("package_name")
                or d.get("packageName")
                or d.get("service_name")
                or d.get("addon_name")
                or d.get("bundle_name")
                or d.get("description")
                or d.get("title")
                or parent_key.replace("_", " ").title()
                or "Data Quota"
            ).strip()
            category = locked_cat or _fallback_category(parent_key, item_name=name, from_list=from_list)

            # Free Data on MySLT often delivers limit="0.0", used="47.0" (unmetered promo/night usage)
            uncapped = False
            if category == "Free Data" and limit_v == 0.0 and used_v > 0 and rem_raw is None:
                uncapped = True
            elif limit_v == 0.0 and (used_v > 0 or rem_v > 0):
                limit_v = round(used_v + rem_v, 2)

            if limit_v == 0.0 and used_v == 0.0 and rem_v == 0.0:
                return None

            expiry = str(d.get("expiry_date") or d.get("expiryDate") or d.get("expire_date") or d.get("validity") or "").strip()
            pct = round((rem_v / limit_v) * 100, 1) if limit_v > 0 else 0.0

            sig = (category, name.lower(), round(limit_v, 2), round(used_v, 2), round(rem_v, 2), expiry)
            if sig in seen_keys:
                return None
            seen_keys.add(sig)
            return {
                "category": category,
                "name": name,
                "used": round(used_v, 2),
                "remaining": round(rem_v, 2),
                "limit": round(limit_v, 2),
                "unit": "GB",
                "percentage": max(0.0, min(100.0, round(pct, 1))),
                "expiry_date": expiry,
                "uncapped": uncapped,
                "_is_summary": (not from_list) and _is_summary_key(parent_key, d),
                "_from_list": from_list,
            }

        def _walk_section(node, parent_key: str, locked_cat: str | None, from_list: bool = False) -> None:
            if isinstance(node, dict):
                b = _extract_one(node, parent_key, locked_cat=locked_cat, from_list=from_list)
                if b:
                    raw_buckets.append(b)
                for k, v in node.items():
                    if isinstance(v, (dict, list)):
                        next_cat = locked_cat or _route_top_key(k)
                        next_key = f"{parent_key} {k}".strip() if parent_key else k
                        _walk_section(v, next_key, locked_cat=next_cat, from_list=from_list or isinstance(v, list))
            elif isinstance(node, list):
                for item in node:
                    if isinstance(item, (dict, list)):
                        _walk_section(item, parent_key, locked_cat=locked_cat, from_list=True)

        if isinstance(root, dict):
            # Extract flat root metrics only if root itself is a flat single-bucket dict
            root_b = _extract_one(root, "main_package", locked_cat="Main Package", from_list=False)
            if root_b:
                raw_buckets.append(root_b)
            for top_k, top_v in root.items():
                if isinstance(top_v, (dict, list)):
                    sec_cat = _route_top_key(top_k)
                    _walk_section(top_v, top_k, locked_cat=sec_cat, from_list=isinstance(top_v, list))
        elif isinstance(root, list):
            _walk_section(root, "", locked_cat=None, from_list=True)

        by_cat: dict[str, list[dict]] = {}
        for b in raw_buckets:
            by_cat.setdefault(b["category"], []).append(b)

        final_buckets: list[dict] = []
        for cat, items in by_cat.items():
            individuals = [x for x in items if x["_from_list"] and not x["_is_summary"]]
            if cat == "Main Package":
                # Prefer my_package_summary total limit, enriched with expiry_date from my_package_info.usageDetails
                best_expiry = next((x["expiry_date"] for x in items if x.get("expiry_date")), "")
                summaries = [x for x in items if not x["_from_list"]]
                primary_cand = sorted(summaries or items, key=lambda x: x["limit"], reverse=True)[0]
                if best_expiry and not primary_cand.get("expiry_date"):
                    primary_cand["expiry_date"] = best_expiry
                if main_pkg_name and main_pkg_name != "SLTMobitel Active Plan":
                    primary_cand["name"] = main_pkg_name
                kept = [primary_cand]
            elif len(individuals) >= 1 and len(individuals) < len(items):
                kept = individuals
            else:
                kept = items

            if cat != "Main Package" and len(kept) >= 3:
                filtered = []
                for idx, cand in enumerate(kept):
                    others = [o for j, o in enumerate(kept) if j != idx]
                    other_sum = round(sum(o["limit"] for o in others), 2)
                    if (not cand["_from_list"]) and abs(cand["limit"] - other_sum) <= 0.15:
                        continue
                    filtered.append(cand)
                kept = filtered or kept

            final_buckets.extend(kept)

        # Canonical MySLT portal order: Main Package, Extra GB, Bonus Data, Add-Ons Data, Free Data
        cat_order = {"Main Package": 0, "Extra GB": 1, "Bonus Data": 2, "Data Add-On": 3, "Free Data": 4}
        final_buckets.sort(key=lambda x: (cat_order.get(x["category"], 9), -x["limit"]))

        cleaned: list[dict] = []
        friendly = {
            "Data Add-On": "Add-Ons Data",
            "Extra GB": "Extra GB",
            "Bonus Data": "Bonus Data",
            "Free Data": "Free Data",
        }
        for idx, b in enumerate(final_buckets):
            nice_name = b["name"]
            if (
                re.search(r"summary$", nice_name.strip(), re.IGNORECASE)
                or nice_name.lower().startswith(("vas data", "extra gb", "free data", "bonus data", "add-ons data", "addons data"))
            ):
                nice_name = friendly.get(b["category"], re.sub(r"\s*summary$", "", nice_name, flags=re.IGNORECASE).strip())
            cleaned.append({
                "category": b["category"],
                "name": nice_name,
                "used": b["used"],
                "remaining": b["remaining"],
                "limit": b["limit"],
                "unit": b["unit"],
                "percentage": b["percentage"],
                "expiry_date": b["expiry_date"],
                "uncapped": bool(b.get("uncapped", False)),
                "is_primary": idx == 0,
                "is_summary": bool(b["_is_summary"]) or "summary" in b["name"].lower(),
            })
        return cleaned

    @classmethod
    def _addon_category(cls, text: str) -> str:
        k = re.sub(r"free_?unit\w*", "", str(text or "").lower())
        if any(w in k for w in ("extra", "topup", "top up", "top_up", "extragb")):
            return "Extra GB"
        if any(w in k for w in ("bonus", "loyalty", "gift")):
            return "Bonus Data"
        if any(w in k for w in (
            "vas", "addon", "add-on", "add on", "add_on", "addons", "add_ons", "bundle", "bbvas",
            "youtube", "zoom", "gaming", "messenger", "lms", "netflix", "meet", "work", "study",
            "learn", "social", "tiktok", "whatsapp", "instagram", "facebook", "entertainment",
            "stream", "video", "7xfun", "7x", "peotvgo", "peo mobile", "kaspersky", "duthaya",
            "kimaki", "storage", "teams", "spotify", "viber", "telegram", "roole", "flick", "edu",
        )):
            return "Data Add-On"
        if any(w in k for w in ("free", "happy", "midnight", "night", "promo")):
            return "Free Data"
        return "Main Package"

    @classmethod
    def _to_gb(cls, value, unit: str) -> float:
        v = cls._safe_float(value, 0.0)
        u = str(unit or "").strip().lower()
        if u in ("gb", "g", "gbyte", "gigabyte"):
            return round(v, 2)
        if u in ("mb", "m", "mbyte", "megabyte", "1106"):
            return round(v / 1024.0, 2)
        if u in ("kb", "k", "kbyte", "1107"):
            return round(v / (1024.0 ** 2), 2)
        if u in ("b", "byte", "bytes", "1108"):
            return round(v / (1024.0 ** 3), 2)
        # Unit unknown: infer from magnitude
        if v > 10_000_000:
            return round(v / (1024.0 ** 3), 2)
        if v > 5_000:
            return round(v / 1024.0, 2)
        return round(v, 2)

    @classmethod
    def _parse_individual_packs(cls, payload) -> list[dict]:
        """
        Extracts individually purchased add-on / extra GB / bonus packs (e.g. 30 GB + 20 GB separately)
        from `show_lte_purchased_packages` style payloads (free units with packageName, category, amounts, expiry).
        """
        packs: list[dict] = []
        seen: set[tuple] = set()
        name_keys = ("packageName", "package_name", "offeringName", "OFFERING_NAME", "offerName", "freeUnitTypeName",
                     "freeUnitName", "bundleName", "addonName", "name")
        total_keys = ("totalInitialAmount", "initialAmount", "totalAmount", "total_amount", "limit", "volume",
                      "total_gb", "totalGB", "DATA_VOLUME_GB", "quota")
        unused_keys = ("totalUnusedAmount", "unusedAmount", "remainingAmount", "remaining", "remaining_gb",
                       "balance", "available", "currentAmount")
        used_keys = ("usedAmount", "totalUsedAmount", "used", "used_gb", "consumedAmount")
        expiry_keys = ("expireTime", "expiryTime", "expiry_date", "expiryDate", "expire_date", "validTo",
                       "endTime", "statusExpireTime", "effectiveTo")

        def _first(d: dict, keys):
            for k in keys:
                if k in d and d[k] not in (None, ""):
                    return d[k]
            return None

        def _walk(node, ctx: str = ""):
            if isinstance(node, list):
                for it in node:
                    _walk(it, ctx)
                return
            if not isinstance(node, dict):
                return
            name = _first(node, name_keys)
            cat_hint = str(node.get("packageCategory") or node.get("category") or node.get("freeUnitType") or "")
            if isinstance(name, str) and name.strip():
                unit = str(node.get("measureUnit") or node.get("measureUnitName") or node.get("unit")
                           or node.get("volume_unit") or "")
                total_raw = _first(node, total_keys)
                unused_raw = _first(node, unused_keys)
                used_raw = _first(node, used_keys)
                limit_gb = cls._to_gb(total_raw, unit) if total_raw is not None else 0.0
                rem_gb = cls._to_gb(unused_raw, unit) if unused_raw is not None else None
                used_gb = cls._to_gb(used_raw, unit) if used_raw is not None else None
                if limit_gb == 0.0:
                    m = re.search(r"(\d+(?:\.\d+)?)\s*GB", name, re.IGNORECASE)
                    if m:
                        limit_gb = float(m.group(1))
                if rem_gb is None and used_gb is not None and limit_gb > 0:
                    rem_gb = round(max(0.0, limit_gb - used_gb), 2)
                if used_gb is None and rem_gb is not None and limit_gb > 0:
                    used_gb = round(max(0.0, limit_gb - rem_gb), 2)
                category = cls._addon_category(f"{cat_hint} {name} {ctx}")
                if limit_gb > 0 and category != "Main Package":
                    expiry = str(_first(node, expiry_keys) or "").strip()
                    if re.fullmatch(r"\d{14}", expiry):
                        expiry = f"{expiry[0:4]}-{expiry[4:6]}-{expiry[6:8]}"
                    sig = (name.strip().lower(), round(limit_gb, 2), expiry)
                    if sig not in seen:
                        seen.add(sig)
                        rem_val = round(rem_gb, 2) if rem_gb is not None else None
                        packs.append({
                            "category": category,
                            "name": name.strip(),
                            "limit": round(limit_gb, 2),
                            "remaining": rem_val,
                            "used": round(used_gb, 2) if used_gb is not None else None,
                            "unit": "GB",
                            "expiry_date": expiry,
                        })
            for k, v in node.items():
                if isinstance(v, (dict, list)):
                    _walk(v, f"{ctx} {k}")

        _walk(payload)
        return packs

    @classmethod
    def _merge_individual_packs(cls, buckets: list[dict], packs: list[dict]) -> list[dict]:
        """
        Replaces merged per-category summary buckets (e.g. 'VAS Data Add-Ons 50 GB') with the individual
        purchased packs (30 GB + 20 GB). If a pack has no usage figures, usage is apportioned from the summary.
        """
        if not packs:
            return buckets
        result = [dict(b) for b in buckets]
        packs_by_cat: dict[str, list[dict]] = {}
        for p in packs:
            packs_by_cat.setdefault(p["category"], []).append(p)

        for cat, cat_packs in packs_by_cat.items():
            summary_idx = next(
                (i for i, b in enumerate(result) if b["category"] == cat and not b.get("is_primary")), None
            )
            summary = result[summary_idx] if summary_idx is not None else None
            summary_limit = summary["limit"] if summary else 0.0
            summary_rem = summary["remaining"] if summary else 0.0
            pack_total = sum(p["limit"] for p in cat_packs) or 1.0

            new_items = []
            for p in cat_packs:
                rem = p["remaining"]
                if rem is None:
                    # Apportion remaining proportionally from the category summary
                    rem = round(summary_rem * (p["limit"] / pack_total), 2) if summary else p["limit"]
                rem = max(0.0, min(rem, p["limit"]))
                used = p["used"] if p["used"] is not None else round(max(0.0, p["limit"] - rem), 2)
                new_items.append({
                    "category": summary["category"] if summary else cat,
                    "name": p["name"],
                    "used": round(used, 2),
                    "remaining": round(rem, 2),
                    "limit": p["limit"],
                    "unit": "GB",
                    "percentage": round((rem / p["limit"]) * 100, 1) if p["limit"] > 0 else 0.0,
                    "expiry_date": p["expiry_date"] or (summary or {}).get("expiry_date", ""),
                    "is_primary": False,
                    "is_summary": False,
                })

            if summary_idx is not None and (len(new_items) >= 2 or abs(summary_limit - pack_total) <= 0.6):
                result = result[:summary_idx] + new_items + result[summary_idx + 1:]
            elif summary_idx is None:
                result.extend(new_items)
        return result

    @classmethod
    def _parse_active_services(cls, svc_payload) -> list[dict]:
        """Extracts deduplicated Broadband, Voice, and PEOTV services from `show_service_detail`."""
        services: list[dict] = []
        seen_svc: set[tuple] = set()
        if not isinstance(svc_payload, dict):
            return services
        mapping = [
            ("listofBBSService", "Broadband"),
            ("listofVoiceService", "Voice"),
            ("listofPEOService", "PEOTV"),
            ("broadband", "Broadband"),
            ("voice", "Voice"),
            ("peotv", "PEOTV"),
        ]

        def _add_svc(label: str, sid: str, name: str, status: str):
            key = (label, sid.strip(), name.strip().lower())
            if key in seen_svc:
                return
            seen_svc.add(key)
            services.append({
                "type": label,
                "service_id": sid.strip(),
                "name": name.replace("_", " ").strip(),
                "status": status.strip(),
            })

        def _scan(d: dict):
            for key, label in mapping:
                items = d.get(key)
                if isinstance(items, list):
                    for it in items:
                        if isinstance(it, dict):
                            _add_svc(
                                label,
                                str(it.get("serviceID") or it.get("serviceId") or it.get("service_id") or it.get("id") or ""),
                                str(it.get("packageName") or it.get("serviceName") or it.get("productName") or it.get("name") or label),
                                str(it.get("serviceStatus") or it.get("status") or "ACTIVE"),
                            )
                        elif isinstance(it, str) and it.strip():
                            _add_svc(label, it.strip(), label, "ACTIVE")
            for v in d.values():
                if isinstance(v, dict):
                    _scan(v)

        _scan(svc_payload)
        return services

    @classmethod
    def _parse_bill_cycles(cls, bill_payload) -> list[dict]:
        """Extracts past billing cycles from `show_bill_history`."""
        cycles: list[dict] = []
        raw_list = []
        if isinstance(bill_payload, list):
            raw_list = bill_payload
        elif isinstance(bill_payload, dict):
            for k in ("cycles", "billHistory", "bill_history", "bills", "data", "records", "items"):
                if isinstance(bill_payload.get(k), list):
                    raw_list = bill_payload[k]
                    break
            if not raw_list:
                for v in bill_payload.values():
                    if isinstance(v, list) and v and isinstance(v[0], dict):
                        raw_list = v
                        break
        for row in raw_list[:6]:
            if not isinstance(row, dict):
                continue
            cycles.append({
                "bill_month": str(row.get("billMonth") or row.get("bill_month") or row.get("month") or row.get("billDate") or "Cycle"),
                "bill_value": cls._safe_float(row.get("billValue") if row.get("billValue") is not None else row.get("billAmount"), 0.0),
                "payments": cls._safe_float(row.get("payments") if row.get("payments") is not None else row.get("paidAmount"), 0.0),
                "outstanding": cls._safe_float(row.get("outstanding") if row.get("outstanding") is not None else row.get("outstandingBalance"), 0.0),
                "bill_code": str(row.get("billCode") or row.get("bill_code") or row.get("status") or ""),
            })
        return cycles

    @classmethod
    def _parse_offer_list(cls, payload, kind: str) -> list[dict]:
        """Extracts available Extra GB or VAS data add-on packages."""
        offers: list[dict] = []

        def _collect(node, category: str = ""):
            if isinstance(node, list):
                for item in node:
                    if isinstance(item, dict):
                        pkg_id = item.get("packageId") or item.get("package_id") or item.get("id") or item.get("OFFERING_ID")
                        name = item.get("name") or item.get("packageName") or item.get("package_name") or item.get("OFFERING_NAME") or item.get("volume")
                        if pkg_id is not None or name:
                            offers.append({
                                "category": category or kind,
                                "package_id": str(pkg_id or ""),
                                "name": str(name or "Add-On Pack"),
                                "volume_gb": str(item.get("volume") or item.get("DATA_VOLUME_GB") or item.get("data") or ""),
                                "price_rs": cls._safe_float(item.get("price") if item.get("price") is not None else item.get("PRICE_LKR_WITH_TAX"), 0.0),
                                "tax_rs": cls._safe_float(item.get("tax"), 0.0),
                                "validity": str(item.get("validity") or item.get("VALIDITY") or ""),
                            })
                    elif isinstance(item, list):
                        _collect(item, category)
            elif isinstance(node, dict):
                for k, v in node.items():
                    if isinstance(v, (list, dict)):
                        cat = str(node.get("category") or node.get("categoryName") or k).replace("_", " ").title()
                        _collect(v, cat)

        _collect(payload, kind)
        return offers[:24]

    def _build_live_mcp_profile(
        self,
        digits: str,
        auth_data: dict | None = None,
        force_refresh: bool = False,
    ) -> dict:
        """
        Aggregates full live subscriber profile from SLTMobitel MCP Hub with a 120s TTL cache.
        """
        now = time.time()
        if not force_refresh:
            with self._lock:
                cached = self._profile_cache.get(digits)
                if cached and (now - cached[0]) < self.PROFILE_CACHE_TTL_SECONDS:
                    return dict(cached[1])
        svc_res = self.remote_mcp.call_tool("show_service_detail", {"telephone_no": digits}, timeout=15.0)
        gb_res = self.remote_mcp.call_tool("show_gb_balance", {"telephone_no": digits}, timeout=15.0)
        pay_res = self.remote_mcp.call_tool("show_last_payment", {"telephone_no": digits}, timeout=15.0)
        bill_res = self.remote_mcp.call_tool("show_bill_history", {"telephone_no": digits}, timeout=15.0)
        flt_res = self.remote_mcp.call_tool("show_fault_list", {"telephone_no": digits}, timeout=15.0)

        svc = svc_res.get("data") if svc_res.get("ok") else {}
        gb = gb_res.get("data") if gb_res.get("ok") else {}
        pay = pay_res.get("data") if pay_res.get("ok") else {}
        bill_hist = bill_res.get("data") if bill_res.get("ok") else {}
        flt = flt_res.get("data") if flt_res.get("ok") else {}

        # Detect expired server-side MCP session (e.g. after container restart) instead of returning empty data
        combined_err = f"{svc_res.get('error') or ''} {gb_res.get('error') or ''} {svc_res.get('raw_text') or ''} {gb_res.get('raw_text') or ''}".lower()
        if (not svc and not gb) and any(w in combined_err for w in ("not authenticated", "authenticate", "unauthorized", "session")):
            with self._lock:
                self._live_authenticated.pop(digits, None)
                self._profile_cache.pop(digits, None)
            raise PermissionError("Your live MySLT verification session expired. Please click Switch Role and re-verify via OTP.")

        acc_num = (
            self._extract_mcp_str(svc, "accountNo", "account_number", "accountNumber")
            or self._extract_mcp_str(auth_data or {}, "account_number", "accountNo")
            or f"SLT-ACC-{digits}"
        )
        pkg_name = (
            self._extract_mcp_str(gb, "package_name", "packageName", "subscriber_package", "plan_name", "planName")
            or self._extract_mcp_str(svc, "packageName", "package_name", "bb_package_name", "productName")
            or self._extract_mcp_str(auth_data or {}, "package_name", "packageName", "package")
            or "SLTMobitel Active Plan"
        )
        cust_name = (
            self._extract_mcp_str(svc, "customerName", "customer_name", "subscriberName", "fullName")
            or self._extract_mcp_str(auth_data or {}, "customer_name", "subscriber_name", "subscriber_id")
            or f"SLT Subscriber ({digits})"
        )
        # Format numeric subscriber IDs (e.g. 94913128808) into a friendly display label
        if re.fullmatch(r"\d{9,12}", cust_name):
            local_num = ("0" + cust_name[2:]) if (cust_name.startswith("94") and len(cust_name) == 11) else cust_name
            if len(local_num) == 10:
                cust_name = f"{local_num[:3]} {local_num[3:6]} {local_num[6:]}"
        pkg_name = pkg_name.replace("_", " ").strip()

        # Detect service segment from live service detail (skip purchase-catalog calls to keep dashboard fast & usage-only)
        svc_blob = json.dumps(svc, default=str).lower() if svc else ""
        if "fibre" in svc_blob or "fiber" in svc_blob or "ftth" in svc_blob:
            seg, cat = "Fibre", "Fibre Broadband (FTTH)"
        elif "lte" in svc_blob or "4g" in svc_blob:
            seg, cat = "Broadband", "Home Broadband (4G LTE)"
        elif "peo" in svc_blob:
            seg, cat = "PEOTV", "PEOTV"
        else:
            fallback_sub = self._lookup_subscriber_record(digits)
            seg, cat = fallback_sub["service_segment"], fallback_sub["service_category"]

        # Parse ALL data buckets deterministically from `show_gb_balance`
        data_buckets = self._parse_data_buckets(gb, main_pkg_name=pkg_name)
        speed_status = self._extract_mcp_str(gb, "status", "speed_status", "speedStatus")

        # `show_lte_purchased_packages` is strictly an LTE PREPAID tool — never call on Postpaid broadband/LTE
        lte_pkgs_raw = {}
        if "prepaid" in svc_blob or (not data_buckets and ("lte" in svc_blob or "4g" in svc_blob)):
            sub_id_str = self._extract_mcp_str(auth_data or {}, "subscriber_id", "subscriberId") or self._extract_mcp_str(svc, "subscriberId", "subscriber_id")
            cand_no = (
                sub_id_str
                if (sub_id_str and re.fullmatch(r"\d{10,12}", sub_id_str))
                else (("94" + digits[1:]) if (digits.startswith("0") and len(digits) == 10) else digits)
            )
            lte_res = self.remote_mcp.call_tool("show_lte_purchased_packages", {"telephone_no": cand_no}, timeout=6.0)
            if lte_res.get("ok") and lte_res.get("data"):
                cand_data = lte_res.get("data")
                if not (isinstance(cand_data, dict) and (cand_data.get("error") or cand_data.get("isSuccess") is False)):
                    lte_pkgs_raw = cand_data

        if lte_pkgs_raw:
            individual_packs = self._parse_individual_packs(lte_pkgs_raw)
            data_buckets = self._merge_individual_packs(data_buckets, individual_packs)
        with self._lock:
            self._raw_usage_debug[digits] = {
                "show_gb_balance": gb,
                "show_lte_purchased_packages": lte_pkgs_raw,
                "captured_at": int(now),
            }

        active_services = self._parse_active_services(svc)
        bill_cycles = self._parse_bill_cycles(bill_hist)
        available_extra_gb: list[dict] = []
        available_vas_bundles: list[dict] = []

        # Main KPI quota numbers: prefer primary bucket if parsed, else fallback extraction
        if data_buckets:
            primary_bucket = data_buckets[0]
            data_total = primary_bucket["limit"]
            data_remaining = primary_bucket["remaining"]
            quota_unit = primary_bucket["unit"] or "GB"
        else:
            data_total = self._safe_float(
                self._extract_mcp_str(gb, "limit", "total_gb", "totalGB", "package_limit"), 0.0
            )
            used_val = self._safe_float(self._extract_mcp_str(gb, "used", "used_gb", "usedGB"), 0.0)
            rem_str = self._extract_mcp_str(gb, "remaining", "remaining_gb", "remainingGB", "available_gb")
            data_remaining = self._safe_float(rem_str, max(0.0, round(data_total - used_val, 2))) if rem_str else max(0.0, round(data_total - used_val, 2))
            quota_unit = self._extract_mcp_str(gb, "volume_unit", "unit") or "GB"

        # Billing KPIs from show_last_payment + show_bill_history (preserve explicit 0.0 or negative credit balances!)
        outstanding_str = self._extract_mcp_str(pay, "outstandingBalance", "outstanding_balance")
        bill_amount_str = self._extract_mcp_str(pay, "billAmount", "bill_amount")
        bill_amount = self._safe_float(bill_amount_str, 0.0) if bill_amount_str != "" else (
            bill_cycles[0].get("bill_value", 0.0) if bill_cycles else 0.0
        )
        if outstanding_str != "":
            outstanding = self._safe_float(outstanding_str, 0.0)
        elif bill_cycles and bill_cycles[0].get("outstanding") is not None:
            outstanding = float(bill_cycles[0].get("outstanding", 0.0))
        else:
            outstanding = bill_amount
        last_payment_amount = self._safe_float(
            self._extract_mcp_str(pay, "lastPaymentAmount", "last_payment_amount", "paymentAmount"), 0.0
        )
        last_billed = (
            self._extract_mcp_str(pay, "lastBilledDate", "last_billed_date", "dueDate", "billDate")
            or (bill_cycles[0]["bill_month"] if bill_cycles else "Current Cycle")
        )

        # Normalize fault list
        fault_items = []
        if isinstance(flt, list):
            fault_items = flt
        elif isinstance(flt, dict):
            for k in ("faults", "faultList", "data", "items", "records"):
                if isinstance(flt.get(k), list):
                    fault_items = flt[k]
                    break

        current_tickets, previous_tickets = [], []
        for idx, item in enumerate(fault_items[:15]):
            if not isinstance(item, dict):
                continue
            status_val = str(item.get("status") or item.get("faultStatus") or "OPEN").upper()
            mapped = {
                "ticket_id": str(item.get("faultId") or item.get("fault_id") or item.get("id") or f"SLT-FLT-{idx+1}"),
                "account_id": acc_num,
                "service_type": str(item.get("serviceName") or item.get("service_name") or cat),
                "fault_category": str(item.get("natureOfFault") or item.get("faultType") or "SLT Logged Fault"),
                "status": "RESOLVED" if any(w in status_val for w in ("CLOS", "RESOLV", "COMPLET")) else "IN_PROGRESS",
                "created_at": str(item.get("date") or item.get("createdDate") or ""),
                "issue_description": str(item.get("description") or item.get("natureOfFault") or item.get("serviceName") or "Logged via SLT CSM"),
                "assigned_team": "SLTMobitel Regional Support",
                "assigned_officer": str(item.get("assignedOfficer") or "SLTMobitel Field Ops"),
                "officer_updates": [],
            }
            if mapped["status"] == "RESOLVED":
                previous_tickets.append(mapped)
            else:
                current_tickets.append(mapped)

        # Also include any tickets logged via the portal / AI Assistant during this session for this subscriber
        with self._lock:
            local_matches = [
                t for t in reversed(self._mock_tickets)
                if t.get("account_id") in (acc_num, f"SLT-ACC-{digits}", digits)
            ]
        for lt in local_matches:
            if lt["status"] == "RESOLVED":
                previous_tickets.insert(0, lt)
            else:
                current_tickets.insert(0, lt)

        profile = {
            "account_id": acc_num,
            "connection_number": digits,
            "telephone_number": digits,
            "email": self._extract_mcp_str(svc, "email", "emailAddress") or "Verified via MySLT",
            "customer_name": cust_name,
            "service_address": self._extract_mcp_str(svc, "address", "serviceAddress") or "Registered SLTMobitel Premises",
            "service_segment": seg,
            "service_category": cat,
            "connection_status": self._extract_mcp_str(svc, "status", "connectionStatus", "serviceStatus") or "ACTIVE",
            "subscribed_package": pkg_name,
            "monthly_rental_rs": bill_amount,
            "current_balance_rs": outstanding,
            "last_payment_rs": last_payment_amount,
            "credit_limit_rs": max(15000.0, outstanding),
            "available_credit_rs": max(0.0, max(15000.0, outstanding) - outstanding),
            "bill_due_date": last_billed,
            "data_total_gb": data_total,
            "data_remaining_gb": data_remaining,
            "quota_label": "Remaining Data Balance",
            "quota_unit": quota_unit,
            "signal_metric_label": "Account Verification",
            "signal_metric_value": "Verified via MySLT",
            "optical_rx_power_dbm": 0.0,
            "speed_status": speed_status,
            "data_buckets": data_buckets,
            "active_services": active_services,
            "billing_summary": {
                "bill_amount_rs": bill_amount,
                "last_payment_rs": last_payment_amount,
                "last_billed_date": last_billed,
                "outstanding_balance_rs": outstanding,
                "cycles": bill_cycles,
            },
            "available_extra_gb": available_extra_gb,
            "available_vas_bundles": available_vas_bundles,
            "open_tickets_count": len(current_tickets),
            "current_tickets": current_tickets,
            "previous_tickets": previous_tickets,
            "recent_tickets": (current_tickets + previous_tickets)[:6],
            "is_mock_data": False,
            "gateway_status": "LIVE_VERIFIED",
            "cached_at": int(now),
        }
        with self._lock:
            self._profile_cache[digits] = (now, dict(profile))
            if digits in self._live_authenticated:
                self._live_authenticated[digits]["profile"] = profile
        return profile

    def query_live_mcp_account_context(self, identifier: str, user_query: str) -> dict | None:
        """
        For a live-authenticated Existing Customer, invokes the exact SLTMobitel MCP Hub
        read-only tool(s) matching their question and returns structured live telemetry.
        """
        digits = self._normalize_connection_number(identifier)
        if not self.is_live_authenticated(digits):
            return None

        q = user_query.lower()
        tools_called: list[str] = []
        results: dict[str, object] = {}

        if any(w in q for w in ("bill", "invoice", "history", "statement", "past 3")):
            tools_called.append("show_bill_history")
            results["bill_history"] = self.remote_mcp.call_tool("show_bill_history", {"telephone_no": digits})
            tools_called.append("show_last_payment")
            results["last_payment"] = self.remote_mcp.call_tool("show_last_payment", {"telephone_no": digits})
        elif any(w in q for w in ("payment", "paid", "outstanding", "due")):
            tools_called.append("show_last_payment")
            results["last_payment"] = self.remote_mcp.call_tool("show_last_payment", {"telephone_no": digits})
        elif any(w in q for w in ("daily usage", "today usage", "per day", "day usage")):
            bill_day = datetime.now(timezone.utc).day
            tools_called.append("show_daily_usage")
            results["daily_usage"] = self.remote_mcp.call_tool("show_daily_usage", {"telephone_no": digits, "bill_date": bill_day})
        elif any(w in q for w in ("extra gb", "extra data", "top up", "top-up")):
            gb_res = self.remote_mcp.call_tool("show_gb_balance", {"telephone_no": digits})
            pkg_name = str(self._extract_mcp_field(gb_res.get("data"), "package_name", "packageName", "package") or "")
            tools_called.extend(["show_gb_balance", "show_extra_gb_packages"])
            results["gb_balance"] = gb_res
            if pkg_name:
                results["extra_gb_packages"] = self.remote_mcp.call_tool(
                    "show_extra_gb_packages", {"telephone_no": digits, "package_name": pkg_name}
                )
        elif any(w in q for w in ("vas", "add-on", "addon", "bundle")):
            gb_res = self.remote_mcp.call_tool("show_gb_balance", {"telephone_no": digits})
            pkg_name = str(self._extract_mcp_field(gb_res.get("data"), "package_name", "packageName", "package") or "")
            tools_called.extend(["show_gb_balance", "show_vas_data_bundle_packages"])
            results["gb_balance"] = gb_res
            if pkg_name:
                results["vas_data_bundles"] = self.remote_mcp.call_tool(
                    "show_vas_data_bundle_packages", {"telephone_no": digits, "package_name": pkg_name}
                )
        elif any(w in q for w in ("fault", "complaint", "ticket")):
            tools_called.append("show_fault_list")
            results["fault_list"] = self.remote_mcp.call_tool("show_fault_list", {"telephone_no": digits})
        elif any(w in q for w in ("wallet", "prepaid", "reload")):
            tools_called.extend(["show_lte_subscriber_status", "show_lte_wallet_detail", "show_lte_purchased_packages"])
            results["lte_status"] = self.remote_mcp.call_tool("show_lte_subscriber_status", {"telephone_no": digits})
            results["lte_wallet"] = self.remote_mcp.call_tool("show_lte_wallet_detail", {"telephone_no": digits})
            results["lte_packages"] = self.remote_mcp.call_tool("show_lte_purchased_packages", {"telephone_no": digits})
        else:
            tools_called.extend(["show_gb_balance", "show_service_detail", "show_last_payment"])
            results["gb_balance"] = self.remote_mcp.call_tool("show_gb_balance", {"telephone_no": digits})
            results["service_detail"] = self.remote_mcp.call_tool("show_service_detail", {"telephone_no": digits})
            results["last_payment"] = self.remote_mcp.call_tool("show_last_payment", {"telephone_no": digits})

        return {
            "connection_number": digits,
            "tools_called": tools_called,
            "results": {k: (v.get("data") if isinstance(v, dict) else v) for k, v in results.items()},
        }

    def get_account_profile(
        self,
        identifier: str = "0112456789",
        service_segment: str | None = None,
        force_refresh: bool = False,
    ) -> dict:
        """
        Fetches customer account overview, credit limit, subscribed package, data balance,
        current (active) tickets, and previous (resolved) tickets.
        Auto-detects service segment from connection number if service_segment is not specified.
        """
        clean_id = re.sub(r"[^0-9a-zA-Z\-]", "", str(identifier)).strip() or "0112456789"
        digits = self._normalize_connection_number(clean_id)
        acc_num = clean_id if clean_id.startswith("SLT-ACC-") else f"SLT-ACC-{digits}"

        # Live SLTMobitel MCP Hub profile (with 120s TTL cache) for OTP-verified real customers
        if self.is_live_authenticated(digits):
            try:
                return self._build_live_mcp_profile(digits, force_refresh=force_refresh)
            except PermissionError:
                raise
            except Exception:
                pass
        elif (
            digits not in self.SUBSCRIBER_DIRECTORY
            and self.is_live_mcp_enabled
            and os.getenv("SLT_ENV", "dev").strip().lower() == "prod"
        ):
            raise PermissionError(
                "Your live MySLT verification session expired after a server update. Please click Switch Role and re-verify via OTP."
            )

        if self.is_live_crm_enabled:
            try:
                import urllib.request
                import json
                req = urllib.request.Request(
                    f"{self.api_endpoint}/profile?account_id={acc_num}",
                    headers={
                        "x-api-key": self.api_key,
                        "Accept": "application/json",
                        "User-Agent": "SLTMobitel-UnifiedAgent/1.0"
                    }
                )
                with urllib.request.urlopen(req, timeout=4) as resp:
                    if resp.status == 200:
                        data = json.loads(resp.read().decode("utf-8"))
                        data["is_mock_data"] = False
                        return data
            except Exception:
                pass

        # Resolve profile by connection number first; override template only if caller explicitly specifies a different segment
        sub = self._lookup_subscriber_record(digits)
        if service_segment:
            seg_l = service_segment.strip().lower()
            if ("peo" in seg_l or "tv" in seg_l) and sub["service_segment"] != "PEOTV":
                sub = dict(self.SUBSCRIBER_DIRECTORY["0812233445"])
            elif ("broadband" in seg_l or "lte" in seg_l or "4g" in seg_l) and sub["service_segment"] != "Broadband":
                sub = dict(self.SUBSCRIBER_DIRECTORY["0112889941"])
            elif ("mobile" in seg_l or "mobitel" in seg_l) and sub["service_segment"] != "SLT Mobitel":
                sub = dict(self.SUBSCRIBER_DIRECTORY["0712345678"])

        # Separate current (active) tickets vs previous (resolved) tickets for this subscriber
        acc_tickets = [t for t in reversed(self._mock_tickets) if t["account_id"] == acc_num]
        # If no tickets directly match a custom entered number, show empty lists cleanly
        current_tickets = [t for t in acc_tickets if t["status"] != "RESOLVED"]
        previous_tickets = [t for t in acc_tickets if t["status"] == "RESOLVED"]

        credit_limit = float(sub.get("credit_limit_rs", 15000.0))
        current_balance = float(sub.get("current_balance_rs", 4790.0))
        available_credit = max(0.0, credit_limit - current_balance)

        stub_total = float(sub["data_total_gb"])
        stub_rem = float(sub["data_remaining_gb"])
        stub_used = round(max(0.0, stub_total - stub_rem), 2)
        stub_unit = sub["quota_unit"]
        stub_buckets = [
            {
                "category": "Main Package",
                "name": sub["subscribed_package"].split("(")[0].strip(),
                "used": stub_used,
                "remaining": stub_rem,
                "limit": stub_total,
                "unit": stub_unit,
                "percentage": round((stub_rem / stub_total) * 100, 1) if stub_total > 0 else 0.0,
                "expiry_date": "2026-12-31",
                "is_primary": True,
                "is_summary": False,
            },
            {
                "category": "Extra GB",
                "name": "Extra GB",
                "used": 2.5,
                "remaining": 7.5,
                "limit": 10.0,
                "unit": "GB",
                "percentage": 75.0,
                "expiry_date": "2026-12-31",
                "is_primary": False,
                "is_summary": False,
            },
            {
                "category": "Bonus Data",
                "name": "Bonus Data",
                "used": 3.5,
                "remaining": 16.5,
                "limit": 20.0,
                "unit": "GB",
                "percentage": 82.5,
                "expiry_date": "2026-12-31",
                "is_primary": False,
                "is_summary": False,
            },
            {
                "category": "Data Add-On",
                "name": "Add-Ons Data",
                "used": 4.2,
                "remaining": 25.8,
                "limit": 30.0,
                "unit": "GB",
                "percentage": 86.0,
                "expiry_date": "2026-12-25",
                "is_primary": False,
                "is_summary": False,
            },
            {
                "category": "Free Data",
                "name": "Free Data",
                "used": 12.0,
                "remaining": 38.0,
                "limit": 50.0,
                "unit": "GB",
                "percentage": 76.0,
                "expiry_date": "2026-12-31",
                "is_primary": False,
                "is_summary": False,
            },
        ]

        return {
            "account_id": acc_num,
            "connection_number": digits,
            "telephone_number": sub["mobile"],
            "email": sub["email"],
            "customer_name": sub["customer_name"],
            "service_address": sub["service_address"],
            "service_segment": sub["service_segment"],
            "service_category": sub["service_category"],
            "connection_status": sub["connection_status"],
            "subscribed_package": sub["subscribed_package"],
            "monthly_rental_rs": sub["monthly_rental_rs"],
            "current_balance_rs": current_balance,
            "credit_limit_rs": credit_limit,
            "available_credit_rs": available_credit,
            "bill_due_date": "2026-11-28",
            "data_total_gb": sub["data_total_gb"],
            "data_remaining_gb": sub["data_remaining_gb"],
            "quota_label": sub["quota_label"],
            "quota_unit": sub["quota_unit"],
            "signal_metric_label": sub["signal_metric_label"],
            "signal_metric_value": sub["signal_metric_value"],
            "optical_rx_power_dbm": sub["optical_rx_power_dbm"],
            "data_buckets": stub_buckets,
            "open_tickets_count": len(current_tickets),
            "current_tickets": current_tickets,
            "previous_tickets": previous_tickets,
            "recent_tickets": acc_tickets[:6],
            "is_mock_data": True,
            "gateway_status": "CONNECTED_STUB_MODE (Awaiting Live CRM Key)"
        }

    def format_account_context_for_ai(self, identifier: str) -> dict | None:
        """
        Builds a structured, verified live account status summary so the AI Assistant
        can personalize troubleshooting, speed, quota, and billing answers for logged-in Existing Customers.
        """
        if not identifier or not str(identifier).strip():
            return None
        try:
            prof = self.get_account_profile(identifier)
        except Exception:
            return None

        buckets = prof.get("data_buckets") or []
        primary = buckets[0] if buckets else {
            "name": prof.get("subscribed_package", "Main Plan"),
            "remaining": float(prof.get("data_remaining_gb", 0.0)),
            "limit": float(prof.get("data_total_gb", 0.0)),
            "unit": prof.get("quota_unit", "GB"),
        }
        secondary = buckets[1:] if len(buckets) > 1 else []
        extra_gb_rem = sum(float(b["remaining"]) for b in secondary if b.get("category") == "Extra GB")
        vas_rem = sum(float(b["remaining"]) for b in secondary if b.get("category") == "Data Add-On")
        free_bonus_rem = sum(float(b["remaining"]) for b in secondary if b.get("category") in ("Free Data", "Bonus Data"))

        base_rem = float(primary.get("remaining", 0.0))
        base_lim = float(primary.get("limit", 0.0))
        anytime_available = round(base_rem + extra_gb_rem, 2)

        sec_lines = [
            f"  - {b['category']} ({b['name']}): {b['remaining']} {b['unit']} remaining of {b['limit']} {b['unit']}"
            for b in secondary
        ]
        bal = float(prof.get("current_balance_rs", 0.0))
        bal_text = f"Rs. {abs(bal):,.2f} Credit (Paid in Advance)" if bal < 0 else f"Rs. {bal:,.2f}"

        summary_text = (
            f"- Account ID: {prof.get('account_id')} | Connection: {prof.get('connection_status', 'ACTIVE')}\n"
            f"- Service Type: {prof.get('service_category', prof.get('service_segment', 'Broadband'))}\n"
            f"- Subscribed Plan: {prof.get('subscribed_package')}\n"
            f"- Primary Base Quota: {base_rem} {primary.get('unit', 'GB')} remaining of {base_lim} {primary.get('unit', 'GB')} "
            f"({'EXHAUSTED — 0 GB left' if base_rem <= 0 else 'AVAILABLE'})\n"
            + (f"- Secondary Quotas / Add-Ons:\n" + "\n".join(sec_lines) + "\n" if sec_lines else "")
            + f"- Current Bill / Balance: {bal_text}\n"
            + f"- Active Open Fault Tickets: {prof.get('open_tickets_count', 0)}"
        )
        return {
            "account_id": prof.get("account_id"),
            "service_segment": prof.get("service_segment"),
            "subscribed_package": prof.get("subscribed_package"),
            "connection_status": prof.get("connection_status", "ACTIVE"),
            "base_remaining_gb": base_rem,
            "base_limit_gb": base_lim,
            "extra_gb_remaining": round(extra_gb_rem, 2),
            "vas_remaining_gb": round(vas_rem, 2),
            "free_bonus_remaining_gb": round(free_bonus_rem, 2),
            "anytime_available_gb": anytime_available,
            "open_tickets_count": int(prof.get("open_tickets_count", 0)),
            "summary_text": summary_text,
        }

    def get_officer_workloads(self) -> dict:
        """Returns each Technical Officer's live In-Progress count, max cap, and queued ticket count."""
        counts = {o["name"]: 0 for o in self.TECHNICAL_OFFICERS}
        resolved_counts = {o["name"]: 0 for o in self.TECHNICAL_OFFICERS}
        for t in self._mock_tickets:
            off = t.get("assigned_officer", "")
            if off in counts:
                if t["status"] in self.ACTIVE_WORKLOAD_STATUSES:
                    counts[off] += 1
                elif t["status"] == "RESOLVED":
                    resolved_counts[off] += 1

        officers_summary = []
        for o in self.TECHNICAL_OFFICERS:
            active_c = counts[o["name"]]
            officers_summary.append({
                **o,
                "in_progress_count": active_c,
                "resolved_count": resolved_counts[o["name"]],
                "max_in_progress": self.MAX_IN_PROGRESS_PER_OFFICER,
                "at_capacity": active_c >= self.MAX_IN_PROGRESS_PER_OFFICER,
            })

        queued_count = sum(1 for t in self._mock_tickets if t["status"] == "QUEUED")
        return {
            "max_in_progress_per_officer": self.MAX_IN_PROGRESS_PER_OFFICER,
            "queued_tickets_count": queued_count,
            "officers": officers_summary,
        }

    def _assign_least_loaded_officer(self) -> tuple[str, str]:
        """
        Least-Loaded Round-Robin assignment with Maximum In-Progress Cap:
        - Picks the officer with the fewest active In-Progress tickets below MAX_IN_PROGRESS_PER_OFFICER.
        - Breaks ties using round-robin pointer rotation so tasks distribute evenly.
        - If all officers are at maximum capacity, queues the ticket (`QUEUED`).
        """
        workloads = self.get_officer_workloads()["officers"]
        eligible = [
            (idx, o) for idx, o in enumerate(workloads)
            if o["in_progress_count"] < self.MAX_IN_PROGRESS_PER_OFFICER
        ]
        if not eligible:
            return "Queued (All Officers at Max Capacity)", "QUEUED"

        min_load = min(o["in_progress_count"] for _, o in eligible)
        min_candidates = [(idx, o) for idx, o in eligible if o["in_progress_count"] == min_load]

        # Round-robin tie-breaker starting from _rr_pointer
        n = len(workloads)
        min_candidates.sort(key=lambda pair: (pair[0] - self._rr_pointer) % n)
        chosen_idx, chosen_officer = min_candidates[0]
        self._rr_pointer = (chosen_idx + 1) % n
        return chosen_officer["name"], "IN_PROGRESS"

    def _promote_queued_tickets(self):
        """Auto-assigns oldest QUEUED tickets whenever a Technical Officer frees up capacity."""
        for t in self._mock_tickets:
            if t["status"] == "QUEUED":
                officer_name, new_status = self._assign_least_loaded_officer()
                if new_status == "IN_PROGRESS":
                    t["assigned_officer"] = officer_name
                    t["status"] = "IN_PROGRESS"
                    t.setdefault("officer_updates", []).append({
                        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "officer_name": officer_name,
                        "channel": "Auto-Dispatch",
                        "message": f"Ticket automatically assigned to {officer_name} from the priority queue.",
                        "internal_note": "Promoted from QUEUED via least-loaded round-robin.",
                        "status_change": "IN_PROGRESS"
                    })
                else:
                    break

    def create_fault_ticket(
        self,
        identifier: str,
        service_type: str = "Fibre",
        issue_description: str = "Connection fault reported by subscriber",
        contact_number: str | None = None,
        fault_category: str = "General Connectivity Fault",
        led_status: str = "Not Specified",
        router_restarted: bool = False,
        affected_devices: str = "All Devices",
        issue_started: str = "Today",
        impact_level: str = "High (Household Outage)",
        contact_name: str | None = None,
        service_address: str | None = None,
        preferred_visit_slot: str = "Anytime (08:00 - 18:00)"
    ) -> dict:
        """
        Creates and logs a descriptive customer fault ticket and assigns it to the
        least-loaded Technical Officer via Round-Robin (respecting max In-Progress limit).
        """
        clean_id = re.sub(r"[^0-9a-zA-Z\-]", "", str(identifier)).strip() or "0112456789"
        digits = self._normalize_connection_number(clean_id)
        acc_num = clean_id if clean_id.startswith("SLT-ACC-") else f"SLT-ACC-{digits}"

        desc_lower = f"{issue_description} {fault_category} {led_status}".lower()
        svc_lower = service_type.lower()

        if any(w in svc_lower for w in ("peotv", "tv", "channels")):
            category = "PEOTV"
            division = "PEOTV Regional Maintenance & Headend Ops"
        elif any(w in svc_lower for w in ("lte", "4g", "broadband")):
            category = "Home Broadband (4G LTE)"
            division = "Wireless Broadband Operations"
        elif any(w in svc_lower for w in ("mobile", "mobitel")):
            category = "SLT Mobitel"
            division = "SLT Mobitel RAN & Mobile Operations"
        elif any(w in svc_lower for w in ("copper", "voice", "telephone", "landline")):
            category = "Copper Voice / Megaline"
            division = "Copper Network & Cable Maintenance"
        else:
            category = "Fibre Broadband (FTTH)"
            division = "SLT Regional Fibre Operations & GPON Maintenance"

        is_critical = (
            any(w in desc_lower for w in ("los", "red light", "red", "no connection", "down", "not working", "cut", "outage"))
            or "critical" in impact_level.lower()
        )
        priority = "CRITICAL / HIGH" if is_critical else "NORMAL"
        target_sla = "Within 4 Hours (High Priority Optical/Line Fault)" if is_critical else "Within 8 Hours"

        with self._lock:
            assigned_officer, initial_status = self._assign_least_loaded_officer()

            random_num = secrets.randbelow(7000) + 3000
            ticket_id = f"FLT-2026-{random_num}"
            created_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

            ticket_record = {
                "ticket_id": ticket_id,
                "account_id": acc_num,
                "service_type": category,
                "fault_category": fault_category,
                "led_status": led_status,
                "router_restarted": bool(router_restarted),
                "affected_devices": affected_devices,
                "issue_started": issue_started,
                "impact_level": impact_level,
                "status": initial_status,
                "priority": priority,
                "assigned_team": division,
                "assigned_officer": assigned_officer,
                "target_sla": target_sla,
                "created_at": created_at,
                "issue_description": issue_description,
                "contact_name": contact_name or "Kasun Perera",
                "contact_number": contact_number or "071 234 5678",
                "service_address": service_address or "Registered Premises Address",
                "preferred_visit_slot": preferred_visit_slot,
                "officer_updates": [],
                "is_mock_ticket": not self.is_live_crm_enabled
            }
            self._mock_tickets.append(ticket_record)
            self._profile_cache.pop(digits, None)

        restart_label = "Yes (Already restarted)" if router_restarted else "No"
        assignment_line = (
            f"- **Assigned Technical Officer:** {assigned_officer} (Status: `{initial_status}`)\n"
            if initial_status != "QUEUED"
            else f"- **Assignment Status:** `QUEUED` — All Technical Officers are currently at maximum capacity ({self.MAX_IN_PROGRESS_PER_OFFICER} active tasks). Your ticket will be auto-assigned as soon as an officer becomes free.\n"
        )
        summary_md = (
            f"### Fault Ticket Logged Successfully: `{ticket_id}`\n\n"
            f"- **Account Number:** `{acc_num}`\n"
            f"- **Service & Fault Type:** {category} — {fault_category}\n"
            f"- **Router / LED Diagnostics:** `{led_status}` | Router Restarted: {restart_label} | Affected: {affected_devices}\n"
            f"- **Impact & Timeline:** {impact_level} (Started: {issue_started})\n"
            f"- **Detailed Issue Description:** {issue_description}\n"
            f"- **Priority & SLA:** {priority} — {target_sla}\n"
            f"{assignment_line}"
            f"- **Assigned Division:** {division}\n"
            f"- **On-Site Contact:** {ticket_record['contact_name']} (`{ticket_record['contact_number']}`)\n"
            f"- **Premises & Visit Window:** {ticket_record['service_address']} | {preferred_visit_slot}\n\n"
            f"You can track this ticket anytime in **My Account & Fault Tickets** or by calling **1212** quoting **`{ticket_id}`**."
        )

        return {
            "ticket_id": ticket_id,
            "status": initial_status,
            "assigned_officer": assigned_officer,
            "ticket_details": ticket_record,
            "summary_markdown": summary_md
        }

    def get_ticket_status(self, ticket_id: str) -> dict:
        """Retrieves full details and status of an existing fault ticket."""
        clean_tid = ticket_id.strip().upper()
        for t in self._mock_tickets:
            if t["ticket_id"].upper() == clean_tid:
                return {
                    "found": True,
                    "ticket": t,
                    "summary_markdown": (
                        f"### Ticket Reference: `{t['ticket_id']}`\n"
                        f"- **Status:** `{t['status']}` | **Priority:** {t['priority']}\n"
                        f"- **Assigned Technical Officer:** {t.get('assigned_officer', 'Unassigned')}\n"
                        f"- **Service & Fault:** {t['service_type']} — {t.get('fault_category', 'General Fault')}\n"
                        f"- **Diagnostics:** LED: `{t.get('led_status', 'N/A')}` | Restarted: {'Yes' if t.get('router_restarted') else 'No'} | Devices: {t.get('affected_devices', 'N/A')}\n"
                        f"- **Description:** {t['issue_description']}\n"
                        f"- **Assigned Division:** {t['assigned_team']}\n"
                        f"- **Target SLA:** {t.get('target_sla', 'Within 8 Hours')}\n"
                        f"- **Visit Window & Address:** {t.get('preferred_visit_slot', 'Anytime')} — {t.get('service_address', 'Registered Address')}"
                    )
                }
        return {
            "found": False,
            "ticket": None,
            "summary_markdown": f"No fault ticket found matching reference `{ticket_id}`. Please verify the ticket number or call 1212."
        }

    def list_all_tickets(self, status_filter: str | None = None, officer_filter: str | None = None) -> list[dict]:
        """Returns all fault tickets for Technical Officer review, newest first."""
        items = list(reversed(self._mock_tickets))
        if status_filter and status_filter.upper() != "ALL":
            sf = status_filter.upper()
            items = [t for t in items if t["status"].upper() == sf]
        if officer_filter and officer_filter.strip() and officer_filter.upper() != "ALL":
            of = officer_filter.strip().lower()
            items = [t for t in items if of in (t.get("assigned_officer") or "").lower()]
        return items

    def update_ticket(
        self,
        ticket_id: str,
        status: str | None = None,
        officer_name: str | None = None,
        contact_channel: str | None = None,
        customer_message: str | None = None,
        internal_note: str | None = None
    ) -> dict | None:
        """
        Allows a Technical Officer to update a fault ticket's status, assign themselves,
        log an outbound customer contact (Call/SMS/Message), and record internal engineering notes.
        Enforces MAX_IN_PROGRESS_PER_OFFICER and auto-promotes QUEUED tickets on resolution.
        """
        clean_tid = ticket_id.strip().upper()
        with self._lock:
            for t in self._mock_tickets:
                if t["ticket_id"].upper() == clean_tid:
                    target_status = status.strip().upper() if status else t["status"]
                    target_officer = officer_name.strip() if officer_name else t.get("assigned_officer", "")

                    # Enforce max In-Progress cap if moving a ticket into active state for an officer
                    if target_status in self.ACTIVE_WORKLOAD_STATUSES and target_officer:
                        active_for_officer = sum(
                            1 for other in self._mock_tickets
                            if other["ticket_id"] != t["ticket_id"]
                            and other.get("assigned_officer") == target_officer
                            and other["status"] in self.ACTIVE_WORKLOAD_STATUSES
                        )
                        if active_for_officer >= self.MAX_IN_PROGRESS_PER_OFFICER:
                            raise ValueError(
                                f"{target_officer} already has {active_for_officer}/{self.MAX_IN_PROGRESS_PER_OFFICER} "
                                f"active In-Progress tasks (maximum capacity reached). Resolve an existing ticket first."
                            )

                    if status:
                        t["status"] = target_status
                        if t["status"] == "RESOLVED":
                            t["resolved_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                    if officer_name:
                        t["assigned_officer"] = target_officer
                    if customer_message or internal_note or contact_channel:
                        t.setdefault("officer_updates", []).append({
                            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "officer_name": target_officer or "Technical Officer",
                            "channel": contact_channel or "Portal Update",
                            "message": (customer_message or "").strip(),
                            "internal_note": (internal_note or "").strip(),
                            "status_change": t["status"]
                        })

                    # Auto-promote any QUEUED tickets if an officer just freed up a slot
                    if t["status"] == "RESOLVED":
                        self._promote_queued_tickets()
                    return t
        return None
