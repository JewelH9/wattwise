// The kWh counter, styled like the digit wheels on an electricity meter.
export default function Register({ value, label }) {
  const v = Math.min(Math.max(Number(value) || 0, 0), 99999.9);
  const [whole, decimal] = v.toFixed(1).split(".");
  const digits = whole.padStart(5, "0").split("");

  return (
    <figure
      className="register"
      aria-label={`${label}: ${v.toFixed(1)} kilowatt-hours`}
    >
      <div className="register-digits" aria-hidden="true">
        {digits.map((d, i) => (
          <span key={i} className="digit">
            {d}
          </span>
        ))}
        <span className="digit digit-dec">{decimal}</span>
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}
