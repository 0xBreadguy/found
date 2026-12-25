///|
/// Read records from argv (one per argument) or, without arguments, from stdin.
/// Output is all-or-nothing: a malformed payload prints only `ERR|reason`.
async fn main {
  let args = @env.args()
  let lines = if args.length() > 1 {
    args[1:].to_owned()
  } else {
    @stdio.stdin.text
    .read_all()
    .split("\n")
    .map(line => line.to_owned())
    .collect()
  }
  let out = @oracle.evaluate(lines) catch {
    ProtocolError(why) => {
      println("ERR|\{why}")
      @env.exit(2)
    }
  }
  println(out.join("\n"))
}
