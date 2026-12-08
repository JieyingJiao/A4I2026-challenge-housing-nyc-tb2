#!/usr/bin/env python3
"""
filings_description_simulation.py

Simulates realistic, diverse first-person tenant statements ('tenant_description')
for court eviction filing records, reflecting financial hardship, habitability issues,
arrears levels, and eviction notice/proceedings context.
"""

import argparse
import random
from pathlib import Path
import pandas as pd

try:
    from filings_hearing_date_simulation import simulate_hearing_date_for_record
except ImportError:
    from data_preparation.filings_hearing_date_simulation import simulate_hearing_date_for_record


# ------------------------------------------------------------------------------
# Narrative Components for Diverse and Realistic Tenant Statement Generation
# ------------------------------------------------------------------------------

OPENING_CONTEXT = [
    "I received an eviction notice from my landlord after falling behind on rent.",
    "My landlord filed a court case against me for past-due rent.",
    "I am currently facing eviction proceedings in housing court and desperately need help.",
    "A 14-day notice to quit was posted on my door last week.",
    "I am a tenant with a family and we are terrified of losing our apartment due to an active court filing.",
    "Our landlord refuses to work out a repayment plan and initiated eviction court action.",
    "I received a court summons for an eviction hearing scheduled next month.",
    "My landlord is trying to evict us despite ongoing unresolved maintenance and habitability violations.",
]

FINANCIAL_HARDSHIP = [
    "I lost my job when my employer downsized hours, making it impossible to cover the full monthly rent.",
    "An unexpected medical emergency wiped out my savings and caused me to fall behind on payments.",
    "My spouse was hospitalized for several weeks, resulting in lost income and severe financial strain.",
    "I work as an hourly contractor and experienced a drastic cut in shifts over the past few months.",
    "Our household expenses surged after child care costs doubled and utility bills spiked during the winter.",
    "I have been actively interviewing for new employment, but the gap in income left me unable to pay rent on time.",
    "I was on unpaid medical leave following surgery and could only make partial rent payments.",
    "A sudden car breakdown required immediate repair costs so I wouldn't lose my commute to work, causing a budget shortfall.",
]

HABITABILITY_AND_DISREPAIR = [
    "We have had no heat during freezing temperatures and water leaking through the ceiling, but management ignored our repair requests.",
    "Severe black mold in the bathroom and bedrooms has worsened my child's asthma, and the landlord refused to remediate it.",
    "There has been an ongoing rodent and pest infestation that the building supervisor repeatedly failed to address.",
    "Our plumbing backed up multiple times with raw sewage, and I withheld partial rent until repairs were completed.",
    "The landlord neglected broken windows and peeling lead paint despite multiple 311 service complaints.",
    "We have had intermittent hot water outages and exposed electrical wiring that code enforcement cited as hazardous.",
    "Management failed to repair a broken radiator valve, leading to water damage and uninhabitable living conditions.",
]

HOLDOVER_AND_RETALIATION = [
    "The landlord refused to renew my lease and initiated a holdover eviction shortly after I reported housing code violations.",
    "Our building management is attempting a no-fault eviction to renovate the unit and raise the rent above affordable limits.",
    "The property owner claimed an unauthorized occupant after I had a family member stay to help with caregiving.",
    "This filing is retaliatory after tenants in our building organized to demand functional security doors and basic maintenance.",
    "The landlord demanded an exorbitant rent hike mid-tenancy and filed for eviction when I requested lease protections.",
]

ARREARS_AND_RESOLUTION = [
    "I currently owe approximately ${arrears:,.2f} in total arrears and am seeking emergency rental assistance to satisfy the balance.",
    "The claimed back-rent is ${arrears:,.2f}. If granted emergency relief funds or a reasonable mediation schedule, I can remain housed.",
    "My arrears stand at ${arrears:,.2f}. I have applied for municipal grant programs and need temporary legal aid or advocacy.",
    "We owe around ${arrears:,.2f} in unpaid rent. A one-time rental assistance grant would bring my account current immediately.",
    "The landlord is demanding ${arrears:,.2f} in court. With intake triage support and back-rent assistance, we can prevent a default judgment.",
]

CLOSING_REQUEST = [
    "We are asking for emergency rental relief and legal representation to keep our family stably housed.",
    "I need help connecting with rental grant coordinators before a default judgment or writ of possession is issued.",
    "Any guidance on habitability repair escrows and emergency arrears relief would save us from immediate homelessness.",
    "I am committed to paying future rent if we can get assistance with the back balance and required safety repairs.",
    "Please assist us with intake triage so we can present our case and avoid an involuntary displacement.",
]


def generate_tenant_description(row: pd.Series, rng: random.Random) -> str:
    """
    Generates a coherent, context-aware paragraph describing the tenant's housing crisis.
    """
    arrears = float(row.get("median_claimed_arrears_usd", 2500.0) or 2500.0)
    holdovers = int(row.get("holdover_or_no_fault_filings_count", 0) or 0)
    defaults = int(row.get("default_judgments_count", 0) or 0)
    metro = str(row.get("metro_area", "our city"))

    sentences = []

    # 1. Opening context
    sentences.append(rng.choice(OPENING_CONTEXT))

    # 2. Primary cause / hardship
    is_holdover = holdovers > 0 and rng.random() < 0.4
    if is_holdover:
        sentences.append(rng.choice(HOLDOVER_AND_RETALIATION))
    else:
        sentences.append(rng.choice(FINANCIAL_HARDSHIP))

    # 3. Habitability issue (appended in ~60% of cases for rich multi-factor context)
    if rng.random() < 0.60:
        sentences.append(rng.choice(HABITABILITY_AND_DISREPAIR))

    # 4. Arrears & debt context
    arrears_template = rng.choice(ARREARS_AND_RESOLUTION)
    sentences.append(arrears_template.format(arrears=arrears))

    # 5. Default judgment urgency mention (if applicable)
    if defaults > 0 and rng.random() < 0.5:
        sentences.append(f"In our neighborhood in {metro}, court cases move fast and we risk a default judgment if we miss our court date.")

    # 6. Closing call for aid
    sentences.append(rng.choice(CLOSING_REQUEST))

    return " ".join(sentences)


def simulate_filings_descriptions(
    input_path: Path,
    output_path: Path,
    seed: int = 42,
    column_name: str = "tenant_description",
) -> pd.DataFrame:
    """
    Reads eviction filings parquet, simulates tenant descriptions, and writes the updated dataset.
    """
    print(f"Reading input dataset from: {input_path}")
    df = pd.read_parquet(input_path)

    # Clean up any legacy typo column if present
    if "tenante_description" in df.columns:
        df = df.drop(columns=["tenante_description"])

    print(f"Loaded {len(df):,} rows with columns: {list(df.columns)}")

    rng = random.Random(seed)
    print(f"Generating simulated tenant descriptions (seed={seed})...")

    descriptions = [generate_tenant_description(row, rng) for _, row in df.iterrows()]

    # Assign single standard column name
    df[column_name] = descriptions

    # Keep simulated hearing_date in sync deterministically per filing_record_id
    df["hearing_date"] = [
        simulate_hearing_date_for_record(
            filing_record_id=str(row["filing_record_id"]),
            default_judgments_count=int(row.get("default_judgments_count", 0) or 0),
            nonpayment_filings_count=int(row.get("nonpayment_filings_count", 0) or 0),
            seed=seed,
        )
        for _, row in df.iterrows()
    ]

    output_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(output_path, index=False)
    print(f"Successfully saved {len(df):,} rows to: {output_path}")

    return df


def main():
    parser = argparse.ArgumentParser(
        description="Simulate tenant descriptions for court eviction filings parquet dataset."
    )
    default_root = Path(__file__).resolve().parent.parent
    default_input = default_root / "data" / "court_eviction_filings.parquet"
    default_output = default_root / "data" / "court_eviction_filings.parquet"

    parser.add_argument(
        "--input",
        type=Path,
        default=default_input,
        help=f"Path to input parquet file (default: {default_input})",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=default_output,
        help=f"Path to output parquet file (default: {default_output})",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Random seed for deterministic generation (default: 42)",
    )
    parser.add_argument(
        "--col-name",
        type=str,
        default="tenant_description",
        help="Column name for the generated text (default: tenant_description)",
    )

    args = parser.parse_args()

    df = simulate_filings_descriptions(
        input_path=args.input,
        output_path=args.output,
        seed=args.seed,
        column_name=args.col_name,
    )

    print("\n--- Sample Generated Tenant Descriptions (first 3 rows) ---")
    for i, desc in enumerate(df[args.col_name].head(3), start=1):
        print(f"\n[Record {i}]:")
        print(desc)


if __name__ == "__main__":
    main()
